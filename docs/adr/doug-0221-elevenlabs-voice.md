# doug-0221: ElevenLabs as a voice of calls, speaking what GPT-Live writes

Status: accepted, 2026-12-23. This instance's own. Adds to doug-0006 (live voice) and doug-0036 (house voice).

## Context

Calls with agents speak with GPT-Live, the house voice or Gemini Live, each a speech-to-speech model that hears and
speaks in one session. People asked for ElevenLabs voices. ElevenLabs, as used here, turns text into speech: it
neither listens to the call nor writes the answers, and listening was not to change.

## Decision

**A fourth choice, `elevenlabs`, per workspace.** A GPT-Live session, on the same OpenAI key as before, listens,
takes turns, delegates work and writes each answer. Its audio is left unplayed. Its transcript is cut into pieces of
about a sentence, sent to `POST …/live-voice/sessions/{id}/speech`, spoken by ElevenLabs
(`/v1/text-to-speech/{voice}`, MP3) and played in the browser. The transcript is told to the app as the audio plays,
so captions, turns and the quiet that ends a session follow what is heard. When the person talks over it, what was
left to say is dropped.

**Key.** One per workspace, in `live_voice_elevenlabs_keys`, sealed like provider keys, set by who may `configure`.
It is checked by listing the account's voices and is never returned; the apps see its last 4 characters and its
state: not connected, connected, invalid, or without a permission it needs.

**Voices and model.** The voices are the account's (`/v1/voices`). Each agent may pick one; without a pick, one of
the account's is chosen for it, the same on every call. The workspace picks `eleven_flash_v2_5` (default) or
`eleven_multilingual_v2`. No language is sent: both models follow the text.

**No swapping.** A failure (refused key, missing permission, quota, rate limit, network) is said once and ends the
voice. Nothing is retried and no other voice takes its place. A refused key is remembered until another is saved.

**Only where it plays.** An app says it can play it (`tts: ["elevenlabs"]`) when it opens a session. The phone app
and CarPlay do not yet, so the server refuses their calls with `live_voice.elevenlabs_app`; they are configured
there all the same.

## What was reused

The ElevenLabs adapter of voice notes (`packages/adapters/src/voice-out.ts`), the sealing of the live voice key, the
`configure` permission, the GPT-Live session and its sideband, and the house voice's echo-safe playback.

## Consequences

- An OpenAI key (or what pays for GPT-Live) is still needed, and GPT-Live still bills the audio it writes and nobody
  hears. ElevenLabs bills its own account by the character; neither the app's budgets nor its usage records count it.
- A session may ask ElevenLabs for at most 120,000 characters.
- The first sound comes later than with GPT-Live's own voice: a sentence is written, then spoken.
- ElevenLabs receives the text the agents say on calls.
- The room's captions on other people's devices are unchanged; the voice reaches them as the host's audio did.

## Addendum, 2026-12-23: a call with ElevenLabs alone

A workspace with only an ElevenLabs key could not hold a meeting: GPT-Live was still needed to listen and write.

**Who listens is chosen** (`organization_settings.live_voice_elevenlabs_ear`, set by who may `configure`, audited as
`live_voice.elevenlabs_ear_changed`): `gpt-live`, as above, or `elevenlabs`. With none picked, it is GPT-Live where
something pays for it, as before, else ElevenLabs alone.

**With ElevenLabs alone there is no model in the call.** A session opens as `turns`. The app watches the microphone,
records each thing said up to the pause and sends it to `POST …/sessions/{id}/heard`, where ElevenLabs writes it
down (Scribe). The words go to the agent as a message in the conversation (`…/ask` on a call with one agent, the
room's asks in a meeting), the agent answers with its own AI, and ElevenLabs speaks what can be read aloud. Code,
tables, files and cards are only announced as being in the chat. Speaking over the voice stops it.

**Who opens it.** An app says it can record (`stt: ["elevenlabs"]`) besides playing. The web and desktop do.

**Consequences.**
- No OpenAI key is needed. ElevenLabs bills listening and speaking to its own account.
- Answers come later than with GPT-Live: a pause, the words written down, the agent's run, the speech.
- There is no small talk: everything said is asked of an agent, and in a meeting the agents don't answer each other.
- ElevenLabs also receives the audio of what people say on the call. The audio is not kept here.
- A session has at most 120 MB of audio written down.
