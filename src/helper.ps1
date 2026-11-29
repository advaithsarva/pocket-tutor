# Explain Lens's hands. Started once by native.js and kept running, so the Win32 code below compiles only once.
# Reads one command per line on stdin, answers one JSON line on stdout:
#   fg            -> {"app": "...", "title": "...", "pid": n}   the window you were in when you pressed the hotkey
#   copy          -> {"ok": true}   waits until you let go of Shift/Alt/Win/Space, then presses Ctrl+C
#   copyterminal  -> {"ok": true}   the same with Ctrl+Shift+C, because Ctrl+C in a terminal stops the running program
# It never reads the clipboard or writes anything to disk; main.js does the clipboard.

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class LensWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  const uint UP = 0x0002;
  public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  // Shift, Alt, left/right Win, Space: wait (at most 1.5 s) so they don't turn Ctrl+C into another shortcut
  public static void WaitForRelease() {
    for (int i = 0; i < 75; i++) {
      if (!Down(0x10) && !Down(0x12) && !Down(0x5B) && !Down(0x5C) && !Down(0x20)) return;
      Thread.Sleep(20);
    }
  }
  public static void Copy(bool terminal) {
    WaitForRelease();
    keybd_event(0x11, 0, 0, UIntPtr.Zero);               // Ctrl down
    if (terminal) keybd_event(0x10, 0, 0, UIntPtr.Zero); // Shift down
    keybd_event(0x43, 0, 0, UIntPtr.Zero);               // C
    keybd_event(0x43, 0, UP, UIntPtr.Zero);
    if (terminal) keybd_event(0x10, 0, UP, UIntPtr.Zero);
    keybd_event(0x11, 0, UP, UIntPtr.Zero);
  }
}
"@

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($true) {
  $cmd = [Console]::In.ReadLine()
  if ($null -eq $cmd) { break }
  $cmd = $cmd.Trim()
  try {
    if ($cmd -eq 'fg') {
      $h = [LensWin]::GetForegroundWindow()
      $procId = [uint32]0
      [void][LensWin]::GetWindowThreadProcessId($h, [ref]$procId)
      $name = ''
      try { $name = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch {}
      $out = @{ app = $name.ToLower(); title = [LensWin]::Title($h); pid = $procId } | ConvertTo-Json -Compress
    } elseif ($cmd -eq 'copy' -or $cmd -eq 'copyterminal') {
      [LensWin]::Copy($cmd -eq 'copyterminal')
      $out = '{"ok":true}'
    } else {
      $out = (@{ error = "unknown command: $cmd" } | ConvertTo-Json -Compress)
    }
  } catch {
    $out = (@{ error = $_.Exception.Message } | ConvertTo-Json -Compress)
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
