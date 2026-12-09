# Test plan: phone calls first (agreed 2026-12-02)

Goal: the laptop is the phone's Bluetooth headset (Route 1). The phone routes the call to the laptop; Jarvis carries the audio both ways (caller → rep's headset, rep's mic → phone) and listens to both sides.

## 1. SIM calls
| # | Test | Setup | Pass means |
|---|---|---|---|
| S1 | SIM call, laptop as headset (Route 1), row 9 | Phone Link fully exited; wired/USB headset on the laptop; the app bridges the audio | Rep hears the caller through the app, the caller hears the rep, both streams recorded and transcribed separately |
| S2 | SIM call via Phone Link, rows 5/6 | Phone Link on | Done on laptop 1: failed (Intel Bluetooth audio offload). Retest on laptop 2 |
| S3 | S1 on laptop 2 (non-Intel Bluetooth) | As S1 | Compare chips |

## 2. WhatsApp calls
| # | Test | Setup | Pass means |
|---|---|---|---|
| W1 | WhatsApp on phone, laptop as headset (Route 1), rows 7/8 | As S1; pick the laptop as the call's audio device on the phone | As S1 |
| W2 | WhatsApp Desktop, row 4 | Install from the Microsoft Store, call from the laptop | Customer stream = WhatsApp's audio only |
| W3 | W1 on an iPhone and on laptop 2 | | Coverage across phones and chips |

## 3. Later
Teams (row 2), Meet in Chrome/Edge (row 3), Zoom (row 1), browser-only (row 10), 30-minute stability, full phone x laptop matrix.

Every test: English + Hinglish 2-minute scripts, then fill in the test-run form in the dashboard.
