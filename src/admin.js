import { config } from './config.js';
import { addApiKey, listApiKeys, setApiKeyEnabled, deleteApiKey } from './keyring.js';
import { getStats } from './queue.js';

const owner = ctx => config.owners.has(String(ctx.from?.id));
export function registerAdmin(bot) {
  bot.command('admin', async ctx => {
    if (!owner(ctx)) return;
    const s = await getStats();
    await ctx.reply(`Owner control center\nQueued: ${s.queued}\nProcessing: ${s.processing}\nCompleted: ${s.completed}\nFailed: ${s.failed}\n\nCommands:\n/addkey LABEL KEY\n/keys\n/disablekey ID\n/enablekey ID\n/delkey ID`);
  });
  bot.command('addkey', async ctx => {
    if (!owner(ctx)) return;
    const message = ctx.message;
    const raw = message.text.replace(/^\/addkey(?:@\w+)?\s*/i, '').trim();
    try {
      const [label, ...parts] = raw.split(/\s+/);
      if (!label || !parts.length) throw new Error('Usage: /addkey LABEL API_KEY');
      const id = await addApiKey(parts.join(' '), label);
      await ctx.reply(`API key saved securely · ID ${id}`);
    } catch (error) { await ctx.reply(error.message); }
    finally { await ctx.api.deleteMessage(ctx.chat.id, message.message_id).catch(() => {}); }
  });
  bot.command('keys', async ctx => {
    if (!owner(ctx)) return;
    const rows = await listApiKeys();
    if (!rows.length) return ctx.reply('No database API keys configured yet.');
    await ctx.reply(rows.map(k => `#${k.id} · ${k.label} · ${k.enabled ? 'enabled' : 'disabled'} · ${(Number(k.used_today)/1024**3).toFixed(2)} GiB used today`).join('\n'));
  });
  for (const [command, enabled] of [['enablekey', true], ['disablekey', false]]) {
    bot.command(command, async ctx => {
      if (!owner(ctx)) return;
      const id = Number(ctx.match);
      if (!Number.isInteger(id) || id < 1) return ctx.reply(`Usage: /${command} ID`);
      const ok = await setApiKeyEnabled(id, enabled);
      await ctx.reply(ok ? `Key #${id} ${enabled ? 'enabled' : 'disabled'}.` : 'Key not found.');
    });
  }
  bot.command('delkey', async ctx => {
    if (!owner(ctx)) return;
    const id = Number(ctx.match);
    if (!Number.isInteger(id) || id < 1) return ctx.reply('Usage: /delkey ID');
    await ctx.reply(await deleteApiKey(id) ? `Key #${id} deleted.` : 'Key not found.');
  });
}
