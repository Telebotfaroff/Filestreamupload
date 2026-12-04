import asyncio
import json
import os
import sys
from pathlib import Path
from wzgram import Client


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


async def main():
    api_id = os.environ.get('WZGRAM_API_ID', '').strip()
    api_hash = os.environ.get('WZGRAM_API_HASH', '').strip()
    bot_token = os.environ.get('BOT_TOKEN', '').strip()
    session_dir = Path(os.environ.get('WZGRAM_SESSION_DIR', '/tmp/filestreamupload-wzgram'))
    session_dir.mkdir(parents=True, exist_ok=True)

    if not api_id.isdigit() or not api_hash or not bot_token:
        emit({'ready': False, 'error': 'WZGRAM_API_ID, WZGRAM_API_HASH and BOT_TOKEN are required', 'permanent': True})
        return

    # One long-lived client/session per worker process. This prevents a fresh
    # auth.ImportBotAuthorization request for every downloaded Telegram file.
    client = Client(
        name='filestreamupload',
        workdir=str(session_dir),
        api_id=int(api_id),
        api_hash=api_hash,
        bot_token=bot_token,
        in_memory=False
    )

    try:
        await client.start()
    except Exception as exc:
        wait = int(getattr(exc, 'value', 0) or getattr(exc, 'x', 0) or 0)
        if wait:
            emit({
                'ready': False,
                'error': f'Telegram authorization is rate-limited. Wait {wait} seconds before starting this worker again.',
                'retry_after': wait,
                'permanent': True
            })
        else:
            emit({'ready': False, 'error': f'WZGram startup failed: {type(exc).__name__}: {exc}', 'permanent': True})
        return

    emit({'ready': True})
    try:
        while True:
            line = await asyncio.to_thread(sys.stdin.readline)
            if not line:
                break
            request = {}
            try:
                request = json.loads(line)
                request_id = request['id']
                chat_id = int(request['chat_id'])
                message_id = int(request['message_id'])
                output = Path(request['output']).resolve()
                output.parent.mkdir(parents=True, exist_ok=True)

                message = await client.get_messages(chat_id, message_id)
                if not message or getattr(message, 'empty', False):
                    raise RuntimeError('WZGram could not retrieve the original Telegram message')
                if getattr(message, 'media', None) is None:
                    raise RuntimeError('The Telegram message no longer contains downloadable media')

                downloaded = await client.download_media(message, file_name=str(output))
                if not downloaded or not Path(downloaded).is_file():
                    raise RuntimeError('WZGram did not create the downloaded media file')
                emit({'id': request_id, 'ok': True, 'path': str(Path(downloaded).resolve())})
            except Exception as exc:
                wait = int(getattr(exc, 'value', 0) or getattr(exc, 'x', 0) or 0)
                emit({
                    'id': request.get('id') if isinstance(request, dict) else None,
                    'ok': False,
                    'error': f'{type(exc).__name__}: {exc}',
                    'retry_after': wait or None
                })
    finally:
        await client.stop()


if __name__ == '__main__':
    asyncio.run(main())
