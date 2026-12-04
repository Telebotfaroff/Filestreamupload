import asyncio
import os
import sys
from pathlib import Path
from wzgram import Client

async def main():
    if len(sys.argv) != 4:
        raise SystemExit('usage: wzgram_download.py CHAT_ID MESSAGE_ID OUTPUT_PATH')
    api_id = os.environ.get('WZGRAM_API_ID', '').strip()
    api_hash = os.environ.get('WZGRAM_API_HASH', '').strip()
    bot_token = os.environ.get('BOT_TOKEN', '').strip()
    if not api_id.isdigit() or not api_hash or not bot_token:
        raise RuntimeError('WZGRAM_API_ID, WZGRAM_API_HASH and BOT_TOKEN are required')
    chat_id, message_id, output = sys.argv[1], int(sys.argv[2]), str(Path(sys.argv[3]).resolve())
    Path(output).parent.mkdir(parents=True, exist_ok=True)
    client = Client(name='filestreamupload-wzgram', api_id=int(api_id), api_hash=api_hash, bot_token=bot_token, in_memory=True)
    async with client:
        message = await client.get_messages(int(chat_id), message_id)
        if not message or getattr(message, 'empty', False):
            raise RuntimeError('WZGram could not retrieve the original Telegram message')
        if getattr(message, 'media', None) is None:
            raise RuntimeError('The Telegram message no longer contains downloadable media')
        downloaded = await client.download_media(message, file_name=output)
        if not downloaded or not Path(downloaded).is_file():
            raise RuntimeError('WZGram did not create the downloaded media file')
        print(str(Path(downloaded).resolve()))

if __name__ == '__main__':
    asyncio.run(main())
