# Rep laptop: one-time setup for phone calls

Windows only lets Microsoft's **Phone Link** act as the phone's Bluetooth headset, so phone calls reach the laptop (and
DialTip) through Phone Link. These steps keep that link stable. DialTip's **Ready for calls** card on My day checks most of
them every 15 seconds and says what to fix.

## Laptop
1. **Install DialTip** from `http://<office-pc-address>:8000/download` and sign in (press **Find** for the server).
2. **Headset:** use a **wired or USB headset**. Remove any Bluetooth earbuds/headphones from this laptop
   (Settings > Bluetooth & devices > the earbuds > ⋯ > Remove device). Earbuds take the laptop's only call link.
3. **Phone Link starts with Windows:** Settings > Apps > Startup > **Phone Link** on.
   In Phone Link > Settings (gear), turn on "Open Phone Link when I sign in to Windows" if it is there.
4. **Bluetooth stays on when idle:** Device Manager > Bluetooth > your Bluetooth adapter (e.g. Intel Wireless Bluetooth)
   > Properties > **Power Management** > untick "Allow the computer to turn off this device to save power". (Needs admin.)
5. **Power:** Settings > System > Power > Screen and sleep: "When plugged in, put my device to sleep after" = a long time or Never.

## Phone (Android)
6. **Pair from Phone Link:** Phone Link > **Calls** > **Set up**, follow the steps, allow calls and contacts.
7. **Calls on for the laptop:** Settings > Bluetooth > the gear next to the laptop's name > **Calls** on.
8. **Phone Link (Link to Windows) app:** allow it to run in the background (Settings > Apps > Link to Windows >
   Battery > **Unrestricted**), so the phone doesn't close the link to save battery.

iPhone: Phone Link supports calls on iPhone too (pair through Phone Link > iPhone); step 8 does not apply.

## Check
9. Open DialTip: the top of **My day** shows **Ready for calls** in green.
10. Make a short test call from the phone to a teammate: the call audio should play in the headset on the laptop,
    and DialTip pops up **Call detected — Start Jarvis?**.

If something is red, follow the fix shown under it. If Phone Link says "We weren't able to connect to your mobile device":
turn Bluetooth off and on on both, check step 7, then click **Try again** in Phone Link.
Support tool: `dialtip-cli.exe ready` (in the DialTip install folder) prints the same checks.
