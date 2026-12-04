import { Bot, InlineKeyboard } from 'grammy';
import { config } from './config.js';
import { registerUser, enqueue, listJobs, getStats } from './queue.js';
import { registerAdmin } from './admin.js';

const line = '━━━━━━━━━━━━━━━━━━━━';
const escapeHtml = value => String(value ?? '').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
const statusLabel = status => ({
  queued: '🕓 Waiting',
  processing: '⚙️ Processing',
  completed: '✅ Completed',
  failed: '❌ Failed'
}[status] || status);
const formatBytes = value => {
  const n = Number(value || 0);
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`;
};

export function createBot() {
  const bot = new Bot(config.token, { client: { apiRoot: config.botApiRoot } });
  registerAdmin(bot);

  bot.command('start', async ctx => {
    await registerUser(ctx.from);
    const name = escapeHtml(ctx.from.first_name || 'there');
    await ctx.reply(
      `🚀 <b>FileStreamUpload</b>
${line}
Hey ${name}! Welcome aboard.

📤 Send me a Telegram file, video, audio, photo, or a direct download URL.
☁️ I'll upload it to FileNext and send you the share link when it's ready.

<b>Quick actions</b>
• /history — your recent uploads
• /status — live queue status
• /help — how to use the bot`,
      {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard()
          .text('📂 My uploads', 'history')
          .text('📊 Queue status', 'status')
      }
    );
  });

  bot.command('help', async ctx => ctx.reply(
    `📘 <b>How to use FileStreamUpload</b>
${line}

<b>1. Telegram media</b>
Send a document, video, audio, or photo directly here.

<b>2. Direct download URL</b>
Send an HTTP or HTTPS download link. The file will be downloaded and uploaded to FileNext.

<b>3. Get your share link</b>
Wait for the success message. Your FileNext link will appear there.

<b>Useful commands</b>
/start — open the main menu
/history — view your last 10 jobs
/status — see queue activity

💡 You can send up to ${config.maxActivePerUser} active jobs at a time.`,
    { parse_mode: 'HTML' }
  ));

  bot.command('history', async ctx => {
    await registerUser(ctx.from);
    const rows = await listJobs(ctx.from.id);
    if (!rows.length) return ctx.reply(
      `📂 <b>Your upload history</b>
${line}

Nothing here yet. Send a file or direct download URL to get started!`,
      { parse_mode: 'HTML' }
    );
    const items = rows.map(job => {
      const name = String(job.file_name || `Job #${job.id}`).replace(/[<>]/g, '');
      const result = job.result_url ? `\n🔗 ${job.result_url}` : '';
      const size = job.file_size ? `\n📦 ${formatBytes(job.file_size)}` : '';
      return `<b>#${job.id} · ${statusLabel(job.status)}</b>\n📄 ${name}${size}${result}`;
    });
    await ctx.reply(`📂 <b>Your recent uploads</b>
${line}

${items.join(`\n\n`)}`, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  });

  bot.command('status', async ctx => {
    const s = await getStats();
    await ctx.reply(
      `📊 <b>Service queue</b>
${line}

🕓 Waiting: <b>${s.queued}</b>
⚙️ Processing: <b>${s.processing}</b>
✅ Completed: <b>${s.completed}</b>
❌ Failed: <b>${s.failed}</b>

<i>Jobs are processed automatically by available workers.</i>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.callbackQuery('history', async ctx => {
    await ctx.answerCallbackQuery();
    await ctx.reply('📂 Use /history to view your recent uploads.');
  });
  bot.callbackQuery('status', async ctx => {
    await ctx.answerCallbackQuery();
    const s = await getStats();
    await ctx.reply(
      `📊 <b>Service queue</b>
${line}

🕓 Waiting: <b>${s.queued}</b>
⚙️ Processing: <b>${s.processing}</b>
✅ Completed: <b>${s.completed}</b>
❌ Failed: <b>${s.failed}</b>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.on(['message:document','message:video','message:audio','message:photo'], async ctx => {
    await registerUser(ctx.from);
    const msg = ctx.message;
    const media = msg.document || msg.video || msg.audio || msg.photo?.at(-1);
    if (!media) return;
    const fileName = msg.document?.file_name || msg.video?.file_name || msg.audio?.file_name || `telegram-${media.file_id}`;
    const fileSize = media.file_size || null;
    if (fileSize && fileSize > config.maxTelegramFileBytes) {
      return ctx.reply(`⚠️ <b>File is too large</b>

This file exceeds the configured Telegram intake limit of ${formatBytes(config.maxTelegramFileBytes)}.`, { parse_mode: 'HTML' });
    }
    try {
      const id = await enqueue({
        userId: ctx.from.id,
        chatId: ctx.chat.id,
        sourceType: 'telegram',
        source: { messageId: msg.message_id, fileId: media.file_id, fileUniqueId: media.file_unique_id, mimeType: media.mime_type || null },
        fileName,
        fileSize
      });
      await ctx.reply(
        `📥 <b>Added to upload queue</b>
${line}

🆔 Job: <b>#${id}</b>
📄 ${String(fileName).replace(/[<>]/g, '')}
📦 ${formatBytes(fileSize)}

⏳ I'll message you when the FileNext link is ready.`,
        { parse_mode: 'HTML' }
      );
    } catch (error) {
      await ctx.reply(`⚠️ <b>Couldn't queue this file</b>

${String(error.message || 'Please try again later.').replace(/[<>]/g, '')}`, { parse_mode: 'HTML' });
    }
  });

  bot.on('message:text', async ctx => {
    const value = ctx.message.text.trim();
    if (!/^https?:\/\//i.test(value)) return;
    await registerUser(ctx.from);
    if (value.length > config.maxUrlLength) return ctx.reply('⚠️ This URL is too long. Please send a shorter link.');
    let parsed;
    try { parsed = new URL(value); } catch { return ctx.reply('⚠️ That link does not look valid. Please check it and try again.'); }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ctx.reply('⚠️ Only HTTP and HTTPS links are supported.');
    if (config.blockedHosts.has(parsed.hostname.toLowerCase())) return ctx.reply('⛔ This link host is not allowed.');
    if (config.allowedHosts.size && !config.allowedHosts.has(parsed.hostname.toLowerCase())) return ctx.reply('⛔ This link host is not on the allowed list.');
    try {
      const id = await enqueue({ userId: ctx.from.id, chatId: ctx.chat.id, sourceType: 'url', source: { url: parsed.toString() } });
      await ctx.reply(
        `🔗 <b>Link added to queue</b>
${line}

🆔 Job: <b>#${id}</b>
🌐 ${parsed.hostname}

⏳ I'll download the file and upload it to FileNext. You'll receive the share link here.`,
        { parse_mode: 'HTML' }
      );
    } catch (error) {
      await ctx.reply(`⚠️ <b>Couldn't queue this link</b>

${String(error.message || 'Please try again later.').replace(/[<>]/g, '')}`, { parse_mode: 'HTML' });
    }
  });

  bot.catch(err => console.error('[bot] update failed:', err.message));
  return bot;
}
