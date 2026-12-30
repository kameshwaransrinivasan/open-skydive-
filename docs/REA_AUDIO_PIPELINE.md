# REA Audio Pipeline — Skydive (Stage 1)

| Stage | Finding | Label |
|---|---|---|
| Capture | WASAPI via MMDevAPI (`ActivateAudioInterfaceAsync`); `AudioSes.dll`, `MMDevAPI.dll`, `avrt.dll` (MMCSS) loaded in the live process | CONFIRMED BY REA (imports + live module list) |
| Device policy | default microphone, watched for changes; "The microphone disconnected…", "Timed out starting the microphone." | CONFIRMED BY REA (strings) |
| Encoding | statically linked Opus (SILK/CELT sources), `opusPacketMilliseconds` setting | CONFIRMED BY REA |
| Transport | WebRTC audio track to `https+skydive-v1://chatgpt.com/realtime/sd` | CONFIRMED BY REA; UDP endpoints only during sessions OBSERVED |
| Recognition | **No local STT engine or model file ships in `skydive\`.** Audio goes to the remote model; whether it is transcribed server-side or consumed natively is UNKNOWN | CONFIRMED BY REA (absence in shipped files) / UNKNOWN |
| Back-pressure | "The model has not consumed its audio for too long. Reconnect to continue." | CONFIRMED BY REA |
| Task attribution | tasks recorded with `source=spoken_summary` (model-summarised from speech) | OBSERVED (task store metadata) |
| Wake word | No wake-word phrase found; sessions start from the pill/shortcut | INFERRED (static + live) |
| Ducking | `native\dictation-ducking.exe` in the host app | CONFIRMED BY REA |
| Sample rate / frame size | not established | UNKNOWN |
| Voice-to-action latency | not measured | NOT TESTED |

Owner directive 2026-12-30: no further microphone or audio instruments. Audio items stay as above.

## Relevance to SPIDY
SPIDY keeps its **local** Parakeet Tamil Kili STT + Tanglish Normalizer and local wake words ("Spidy", "Hey Spidy"); it does not stream audio to a server. Skydive's model of "stream everything to a realtime model" is **not** adopted (constraint: no cloud LLM, no new STT). The open "Dey Spidy" false-activation failure is unrelated to Skydive and remains a Stage 4 item.
