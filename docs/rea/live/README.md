# Raw live captures: kept offline

The Stage 1 and head-to-head analysis in this folder (`LIVE_EXPERIMENT_LOG.md`) and in the `docs/*COMPARISON*.md` and
`docs/REA_*.md` reports was made from raw captures of the owner's own desktop. Those captures are **not published**
(Deep Audit 0034dae, section 3.1): they hold window titles of unrelated apps, network endpoints, microphone levels
and input timing. They were removed from the repository on 2027-01-01 and kept on the owner's machine.

Git history before that date still contains them; rewriting history is a separate step that needs the owner's
approval (see `docs/GIT_HISTORY_CLEANUP_PLAN.md`).

The SHA-256 values below let the owner prove that an offline copy is the file the analysis used. `.gitignore` now
keeps new `.jsonl`, `.csv` and `.png` captures under `docs/rea/` out of Git.

31 files, 7,895,880 bytes.

| File | Bytes | SHA-256 | Why it is not published |
|---|---:|---|---|
| `docs/rea/evidence/skydive-idle-composer.png` | 5,418 | `527d4e89a159a538ac8dac61a5cbbdc0bdc01cb492773039b2fa1fc6dc0c0f9a` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/L01-notepad.jsonl` | 928,022 | `a8dc12f96926c8a19a5982f4b307af640b6b33804d844a5df5264ce59942c3e7` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L02-idle-mic.csv` | 393,546 | `75564848fb35359e6818b6e61f7dd712fb931bd657ffa6b6498e41fcd27a3e03` | microphone level timeline of the room (dBFS per ~50 ms) |
| `docs/rea/live/L02-idle.jsonl` | 340,882 | `cd875eaf404200f6c3b9f76da15bd084a24a39e2bf75cc9506b1f27e4330669a` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L02-mic-level.csv` | 737,932 | `ca8b82a68cc19f693dcf232ea45523b05744e0e8feecca7ff3c32369c1575b43` | microphone level timeline of the room (dBFS per ~50 ms) |
| `docs/rea/live/L03-mic.csv` | 295,886 | `a1a5612b948a8aed41d85996d31c87a09bd8465e8c85a290739164ab9fe3afaa` | microphone level timeline of the room (dBFS per ~50 ms) |
| `docs/rea/live/L03-observer.jsonl` | 639,027 | `2814af618d883bd6c206e217a07c8e52fe43f8985ff2c68d1e1c7825e5d8f5c1` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L03-origin.csv` | 287,337 | `231b29e36024302ac444e084e2ce823a82e794d07c4f51461f12e2da2018e959` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/L04-input-124056.csv` | 3,026 | `45ba4692c81ac4478106970b26023040a2f385ffbc68585005d2f07d86d3ae56` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/L04-observer-124056.jsonl` | 106,395 | `90bd4bbc5103eedde95bdc8b95a8937b8adab19e7d60898f400edc8628b58e08` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L05-input-142359.csv` | 423 | `4f1c6dd9e62b7584b0b687eb3c6ccc3fe581f4049cc9cf229f39de19e3223f7c` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/L05-observer-142359.jsonl` | 384,663 | `d99cbf4c94ad60ca29cbcd5770aa3d2afd43e18516c595d7331250cdff78bb62` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L05b-input-143637.csv` | 459,714 | `eb7ed82d4ad84f7d525ed34380774a545f254384456cd5d0cdd921d0f98a30f8` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/L05b-observer-143637.jsonl` | 1,421,040 | `fdb95971c50591bf6d456233e89148b7b7ec8a3f3138b65b00880fc97bd58b4f` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/L05b-sequence.txt` | 4,483 | `edb612633a5106cc4e42235d2e5c3e70717de4de339d7a9127389a0e9fb8f5cf` | foreground-window and click sequence of the desktop |
| `docs/rea/live/smoke.jsonl` | 1,653 | `5db604d8869e9bbbc4414dbaeab1788650b96d501e7359da6655ad9a2abe3e91` | observer log: foreground window titles of other apps, idle time, TCP/UDP endpoints |
| `docs/rea/live/h2h/sky-input-231339.csv` | 163,018 | `978d858b6918b2025120aa3c233ad5afd03ef784d04c596496f380580a54d63a` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-hard-234157.csv` | 89,369 | `108edfd1176ea69940c41bfae391d4da66a20b40a1cb6e5c7c65b86bc4233cfa` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-r11-121502.csv` | 57 | `f1fe7d895bf26914cfd6c21c8f3a00ef5284f2faf9bce71b420515f998e5770e` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-r11-121741.csv` | 443,770 | `269a72eabe1e7d7d10afe029bdbb657b7a90d648803e0b2bd9226f75a286d760` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-r11b-125811.csv` | 384,935 | `558c4acc0466289df421db90e2985ed6b48c7ea0a66a9505a663457a6b50fb85` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-set2-012030.csv` | 154,674 | `ccecc598aeab2946f18c626d24d3e3a2fcd3ca51ba64c04e751b8b5ab4d93278` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/sky-input-spelling-012923.csv` | 114,524 | `2a6242563260cad5dbd095f0bc6a0acd0bcda487c61d4be6876173f4187ca7a3` | mouse and keyboard event timing of the desktop |
| `docs/rea/live/h2h/skydive-home-car-people.png` | 93,798 | `e66ebd1acb00bd9c830f6b019a65b9a3d41c2a9f25147957681833f1aafe4338` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/skydive-home.png` | 80,796 | `cbdf822a8e646e7aa9ec926edbd5876db5d07f4a3680c3ae63fd838eaa3c992e` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/skydive-r11-home.png` | 67,481 | `9db651b6d82a65625aec5f8e9f70740acb959647be6f137dc96b3665b46dbee8` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/skydive-sunset.png` | 47,602 | `6c67e28e9031cca4f8bba584407d19fc85500cfe1a460a43c5fe077e38aaf75c` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/spidy-home.png` | 44,833 | `d2d96cea2a435bd17571d98cdab683bc578a9fe6c5827a03a2c0a35418fc60c1` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/spidy-r11-home-car-people.png` | 94,977 | `956f34721944d80b2dad35f8ac6da0f74e9a0001b4dfd33acb131c0059f84bbd` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/spidy-r11-sunset.png` | 76,505 | `c7b4c865363ede0d6bfc36b703457040ec76517a1d940c9b8c4aec2e217ccaff` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
| `docs/rea/live/h2h/spidy-sunset.png` | 30,094 | `aff701f650524a29a16890901b2447df8d6ba4e286ae80d448357883808f1b72` | screenshot of the desktop (drawing plus taskbar thumbnails of other windows) |
