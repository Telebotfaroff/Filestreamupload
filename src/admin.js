import { config } from './config.js';
import { addApiKey, listApiKeys, setApiKeyEnabled, deleteApiKey } from './keyring.js';
import { getStats } from './queue.js';

const owner = ctx => config.owners.has(String(ctx.from?.id));
const usage = 'Send: /addkey YOUR_FILENEXT_API_KEY\nOptional label: /addkey LABEL YOUR_FILENEXT_API_KEY';

export function registerAdmin(bot) {
  bot.command('myid', async ctx => {
    await ctx.reply(`Your Telegram user ID: ${ctx.from?.id ?? 'unavailable'}\nOwner access: ${owner(ctx) ? 'enabled' : 'not enabled'}`);
  });
  bot.command('admin', async ctx => {
    if (!owner(ctx)) return ctx.reply('Owner access is not enabled for your Telegram account. Send /myid and add that numeric ID to BOT_OWNER_IDS, then restart the bot.');
    const s = await getStats();
    await ctx.reply(`Owner control center\nQueued: ${s.queued}\nProcessing: ${s.processing}\nCompleted: ${s.completed}\nFailed: ${s.failed}\n\nCommands:\n/addkey YOUR_API_KEY\n/addkey LABEL YOUR_API_KEY\n/keys\n/disablekey ID\n/enablekey ID\n/delkey ID`);
  });
  bot.command('addkey', async ctx => {
    if (!owner(ctx)) return ctx.reply('Owner access is not enabled. Send /myid, add your numeric ID to BOT_OWNER_IDS, and restart the bot.');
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
        throw new Error('The API key must be one complete token without spaces. ' + usage);
      }
      const id = await addApiKey(apiKey, label);
      await ctx.reply(`FileNext API key saved and enabled · ID #${id}\nUse /keys to verify it.`);
    } catch (error) {
      await ctx.reply(error.message || 'Could not save the API key. Check DATABASE_URL and KEY_ENCRYPTION_SECRET.');
    } finally {
      if (message?.message_id) await ctx.api.deleteMessage(ctx.chat.id, message.message_id).catch(() => {});
    }
  });
  bot.command('keys', async ctx => {
    if (!owner(ctx)) return ctx.reply('Owner access required. Send /myid to check your Telegram ID.');
    try {
      const rows = await listApiKeys();
      if (!rows.length) return ctx.reply('No FileNext API keys are saved. Use /addkey YOUR_API_KEY.');
      await ctx.reply(rows.map(k => `#${k.id} · ${k.label} · ${k.enabled ? 'enabled' : 'disabled'} · ${(Number(k.used_today)/1024**3).toFixed(2)} GiB used today`).join('\n'));
    } catch (error) { await ctx.reply(`Could not read API keys: ${error.message}`); }
  });
  for (const [command, enabled] of [['enablekey', true], ['disablekey', false]]) {
    bot.command(command, async ctx => {
      if (!owner(ctx)) return ctx.reply('Owner access required.');
      const id = Number(ctx.match);
      if (!Number.isInteger(id) || id < 1) return ctx.reply(`Usage: /${command} ID`);
      const ok = await setApiKeyEnabled(id, enabled);
      await ctx.reply(ok ? `Key #${id} ${enabled ? 'enabled' : 'disabled'}.` : 'Key not found.');
    });
  }
  bot.command('delkey', async ctx => {
    if (!owner(ctx)) return ctx.reply('Owner access required.');
    const id = Number(ctx.match);
    if (!Number.isInteger(id) || id < 1) return ctx.reply('Usage: /delkey ID');
    await ctx.reply(await deleteApiKey(id) ? `Key #${id} deleted.` : 'Key not found.');
  });
}
