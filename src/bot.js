import { Bot, InlineKeyboard } from 'grammy';
import { config } from './config.js';
import { registerUser, enqueue, listJobs, getStats } from './queue.js';
import { registerAdmin } from './admin.js';

export function createBot() {
  const bot = new Bot(config.token, { client: { apiRoot: config.botApiRoot } });
  registerAdmin(bot);
  bot.command('start', async ctx => {
    await registerUser(ctx.from);
    await ctx.reply(
      'Welcome to FileStreamUpload!\n\nSend a file/video or a direct download URL and I will add it to FileNext.\n\nCommands: /help /history /status',
      { reply_markup: new InlineKeyboard().text('My history', 'history').text('Service status', 'status') }
    );
  });
  bot.command('help', ctx => ctx.reply('Send a Telegram document, video, audio or photo, or send a direct HTTPS download URL. Your job is queued and processed by available workers.'));
  bot.command('history', async ctx => {
    await registerUser(ctx.from);
    const rows = await listJobs(ctx.from.id);
    if (!rows.length) return ctx.reply('No uploads yet.');
    await ctx.reply(rows.map(x => `#${x.id} · ${x.status}${x.file_name ? ' · '+x.file_name : ''}${x.result_url ? '\\n'+x.result_url : ''}`).join('\n\n'));
  });
  bot.command('status', async ctx => {
    const s = await getStats();
    await ctx.reply(`Queue: ${s.queued} waiting · ${s.processing} processing`);
  });
  bot.callbackQuery('history', async ctx => { await ctx.answerCallbackQuery(); await ctx.reply('Use /history to view your recent jobs.'); });
  bot.callbackQuery('status', async ctx => { await ctx.answerCallbackQuery(); const s=await getStats(); await ctx.reply(`Queue: ${s.queued} waiting · ${s.processing} processing`); });

  bot.on(['message:document','message:video','message:audio','message:photo'], async ctx => {
    await registerUser(ctx.from);
    const msg = ctx.message;
    const media = msg.document || msg.video || msg.audio || msg.photo?.at(-1);
    if (!media) return;
    const fileName = msg.document?.file_name || msg.video?.file_name || msg.audio?.file_name || `telegram-${media.file_id}`;
    const fileSize = media.file_size || null;
    if (fileSize && fileSize > config.maxTelegramFileBytes) return ctx.reply('This file exceeds the configured Telegram intake limit.');
    try {
      const id = await enqueue({ userId: ctx.from.id, chatId: ctx.chat.id, sourceType: 'telegram', source: { messageId: msg.message_id, fileId: media.file_id, fileUniqueId: media.file_unique_id, mimeType: media.mime_type || null }, fileName, fileSize });
      await ctx.reply(`Added to queue · Job #${id}\nFile: ${fileName}`);
    } catch (error) { await ctx.reply(error.message); }
  });

  bot.on('message:text', async ctx => {
    const value = ctx.message.text.trim();
    if (!/^https?:\/\//i.test(value)) return;
    await registerUser(ctx.from);
    if (value.length > config.maxUrlLength) return ctx.reply('That URL is too long.');
    let parsed;
    try { parsed = new URL(value); } catch { return ctx.reply('Invalid URL.'); }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ctx.reply('Only HTTP and HTTPS URLs are supported.');
    if (config.blockedHosts.has(parsed.hostname.toLowerCase())) return ctx.reply('This URL host is not allowed.');
    if (config.allowedHosts.size && !config.allowedHosts.has(parsed.hostname.toLowerCase())) return ctx.reply('This URL host is not on the allowed list.');
    try {
      const id = await enqueue({ userId: ctx.from.id, chatId: ctx.chat.id, sourceType: 'url', source: { url: parsed.toString() } });
      await ctx.reply(`URL added to queue · Job #${id}`);
    } catch (error) { await ctx.reply(error.message); }
  });

  bot.catch(err => console.error('[bot] update failed:', err.message));
  return bot;
}
