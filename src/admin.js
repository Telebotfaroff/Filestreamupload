import { config } from './config.js';
import { addApiKey, listApiKeys, setApiKeyEnabled, deleteApiKey } from './keyring.js';
import { getStats } from './queue.js';

const owner = ctx => config.owners.has(String(ctx.from?.id));
const divider = '━━━━━━━━━━━━━━━━━━━━';
const escape = value => String(value ?? '').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
const usage = 'Usage: /addkey YOUR_FILENEXT_API_KEY\nOr: /addkey LABEL YOUR_FILENEXT_API_KEY';

export function registerAdmin(bot) {
  bot.command('myid', async ctx => {
    await ctx.reply(
      `🪪 <b>Telegram account</b>
${divider}

🆔 Your ID: <code>${ctx.from?.id ?? 'unavailable'}</code>
🔐 Owner access: ${owner(ctx) ? '🟢 Enabled' : '🔴 Not enabled'}

${owner(ctx) ? 'You can use the owner commands.' : 'Add this ID to BOT_OWNER_IDS in your deployment settings, then restart the bot.'}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('admin', async ctx => {
    if (!owner(ctx)) return ctx.reply('⛔ Owner access is not enabled. Send /myid and add your numeric ID to BOT_OWNER_IDS, then restart the bot.');
    const s = await getStats();
    await ctx.reply(
      `🛠 <b>Owner control center</b>
${divider}

📊 <b>Queue overview</b>
🕓 Waiting: ${s.queued}
⚙️ Processing: ${s.processing}
✅ Completed: ${s.completed}
❌ Failed: ${s.failed}

🔑 <b>FileNext API keys</b>
/addkey — add a key
/keys — list saved keys
/enablekey ID — enable a key
/disablekey ID — disable a key
/delkey ID — delete a key

🪪 /myid — check owner access`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('addkey', async ctx => {
    if (!owner(ctx)) return ctx.reply('⛔ Owner access is not enabled. Send /myid to check your Telegram ID.');
    const message = ctx.message;
    const raw = String(ctx.match || '').trim();
    try {
      const parts = raw.split(/\s+/).filter(Boolean);
      if (!parts.length) throw new Error(usage);
      let label = 'key';
      let apiKey = parts[0];
      if (!apiKey.startsWith('fn_live_') && parts.length >= 2) {
        label = parts.shift();
        apiKey = parts.join('');
      } else if (parts.length > 1) {
        throw new Error('The API key must be one complete token without spaces.\n' + usage);
      }
      const id = await addApiKey(apiKey, label);
      await ctx.reply(
        `✅ <b>API key saved successfully</b>
${divider}

🔑 Label: <b>${escape(label)}</b>
🆔 Key ID: <code>#${id}</code>
🟢 Status: Enabled

Use /keys to view your saved keys.`,
        { parse_mode: 'HTML' }
      );
    } catch (error) {
      await ctx.reply(`⚠️ <b>Couldn't add API key</b>

${escape(error.message || 'Check your database and encryption-secret configuration.')}

<i>Your key message will be deleted for privacy.</i>`, { parse_mode: 'HTML' });
    } finally {
      if (message?.message_id) await ctx.api.deleteMessage(ctx.chat.id, message.message_id).catch(() => {});
    }
  });

  bot.command('keys', async ctx => {
    if (!owner(ctx)) return ctx.reply('⛔ Owner access required. Send /myid to check your Telegram ID.');
    try {
      const rows = await listApiKeys();
      if (!rows.length) return ctx.reply(
        `🔑 <b>FileNext API keys</b>
${divider}

No keys saved yet.

Add one with:
/addkey YOUR_FILENEXT_API_KEY`,
        { parse_mode: 'HTML' }
      );
      const items = rows.map(k =>
        `<b>#${k.id} · ${escape(k.label)}</b> ${k.enabled ? '🟢 Enabled' : '🔴 Disabled'}\n📊 ${(Number(k.used_today)/1024**3).toFixed(2)} / 10 GiB used today`
      );
      await ctx.reply(`🔑 <b>FileNext API keys</b>
${divider}

${items.join('\n\n')}

Use /enablekey ID or /disablekey ID to manage a key.`, { parse_mode: 'HTML' });
    } catch (error) {
      await ctx.reply(`⚠️ Could not load API keys: ${escape(error.message)}`, { parse_mode: 'HTML' });
    }
  });

  for (const [command, enabled] of [['enablekey', true], ['disablekey', false]]) {
    bot.command(command, async ctx => {
      if (!owner(ctx)) return ctx.reply('⛔ Owner access required.');
      const id = Number(ctx.match);
      if (!Number.isInteger(id) || id < 1) return ctx.reply(`ℹ️ Usage: /${command} ID`);
      const ok = await setApiKeyEnabled(id, enabled);
      await ctx.reply(ok
        ? `${enabled ? '🟢' : '🔴'} API key <b>#${id}</b> ${enabled ? 'enabled' : 'disabled'}.`
        : `⚠️ API key #${id} was not found.`, { parse_mode: 'HTML' });
    });
  }

  bot.command('delkey', async ctx => {
    if (!owner(ctx)) return ctx.reply('⛔ Owner access required.');
    const id = Number(ctx.match);
    if (!Number.isInteger(id) || id < 1) return ctx.reply('ℹ️ Usage: /delkey ID');
    await ctx.reply(await deleteApiKey(id)
      ? `🗑 API key <b>#${id}</b> deleted.`
      : `⚠️ API key #${id} was not found.`, { parse_mode: 'HTML' });
  });
}
