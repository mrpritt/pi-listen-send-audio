# pi-listen-send-audio

My fork of [pi-listen](https://github.com/codexstar69/pi-listen), prompted by GPT-6.3 Astra getting native audio. I wanted to send my voice to the model, not just a transcript. Now I can hold Space, talk, type something, talk again, and send it all as one prompt.

![Two numbered audio clips with typed text between them in Pi, and their transcripts above the input](assets/send-audio.png)

The numbered clips in the editor each behave like one character. You can type around them or delete one with Backspace. The transcript above the editor lets you check what you said. Press **Enter** when you're ready: Astra gets the original audio clips and the typed text in order; Pi's history gets the readable transcript and the typed text.

## Install

```sh
pi install npm:pi-listen-send-audio
```

If you already use `pi-listen`, disable it in `pi config` or remove it first. Both versions use the same recording shortcuts. The rest of your Pi setup stays as it is.

Select **GPT-6.3 Astra** under **OpenAI Codex** in Pi's model picker. Hold **Space** to record and release to insert a clip. You can also toggle recording with **Ctrl+Shift+V**. If you switch models with clips still in the input, **Super+Alt+T** turns them into editable text without sending.

Astra on `openai-codex` is the native-audio route I've tested. Other models get regular dictation. You can use any transcription backend that pi-listen already supports, and text-to-speech still works as before. Use `/voice-settings` to set them up. See the [pi-listen README](https://github.com/codexstar69/pi-listen/blob/7006a5d59724fe1bfe4d79be0b79d3514c1e19de/README.md) for microphone and backend setup.

## Where the audio goes

Your chosen transcription backend gets the recording to make the transcript. When you send a native-audio prompt, the model provider gets the recording too. With cloud transcription, that's two services; with on-device transcription, only the model provider gets the audio. This extension keeps clips in memory, not on disk: when you reopen a session, you'll see the transcript, but you won't be able to replay the audio. By default, you can record up to two minutes per clip and add up to 20 clips. Change either limit in `/voice-settings` → **General**. There's no extra duration cap for the whole draft, but Astra has a [64 MiB decoded-audio limit per request](https://developers.openai.com/api/docs/guides/audio-understanding).

I built this for my own use and fun. I may not have much time for support. It's MIT-licensed, with the original pi-listen copyright and license in [LICENSE](LICENSE).
