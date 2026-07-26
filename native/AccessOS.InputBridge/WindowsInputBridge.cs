using System.Collections.Concurrent;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace AccessOS.InputBridge;

internal sealed class WindowsInputBridge : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int WhMouseLl = 14;
    private const int HcAction = 0;
    private const int WmQuit = 0x0012;
    private const uint LlkfInjected = 0x10;
    private const uint LlmhfInjected = 0x01;
    private const nuint Marker = 0xA11CE055;

    private readonly ConcurrentDictionary<ushort, bool> heldKeys = new();
    private readonly ConcurrentDictionary<string, bool> heldButtons = new();
    private readonly ManualResetEventSlim hookStarted = new();
    private readonly HookProc keyboardProc;
    private readonly HookProc mouseProc;
    private Thread? hookThread;
    private uint hookThreadId;
    private nint keyboardHook;
    private nint mouseHook;
    private long lastMouseSignal;
    private Exception? hookError;
    private bool disposed;

    public WindowsInputBridge()
    {
        keyboardProc = KeyboardHook;
        mouseProc = MouseHook;
    }

    public event Action<LocalInputEvent>? LocalInput;

    public void Start()
    {
        hookThread = new Thread(HookLoop)
        {
            IsBackground = true,
            Name = "AccessOS physical-input monitor"
        };
        hookThread.Start();
        if (!hookStarted.Wait(TimeSpan.FromSeconds(5)))
            throw new TimeoutException("Windows input hooks did not start.");
        if (hookError is not null)
            throw hookError;
    }

    public void HandleCommand(JsonElement command)
    {
        var type = command.GetProperty("type").GetString();
        switch (type)
        {
            case "pointer":
                MovePointer(command.GetProperty("dx").GetInt32(), command.GetProperty("dy").GetInt32());
                break;
            case "mouseButton":
                MouseButton(
                    command.GetProperty("button").GetString() ?? "left",
                    command.GetProperty("action").GetString() == "down");
                break;
            case "wheel":
                Wheel(command.GetProperty("deltaX").GetDouble(), command.GetProperty("deltaY").GetDouble());
                break;
            case "key":
                Key(
                    command.GetProperty("code").GetString() ?? "",
                    command.GetProperty("action").GetString() == "down",
                    command.TryGetProperty("repeat", out var repeat) && repeat.GetBoolean());
                break;
            case "releaseAll":
                ReleaseAll();
                break;
        }
    }

    public void ReleaseAll()
    {
        foreach (var scanCode in heldKeys.Keys)
            SendKeyboard(scanCode, false);
        heldKeys.Clear();

        foreach (var button in heldButtons.Keys)
            SendMouseButton(button, false);
        heldButtons.Clear();
    }

    private void HookLoop()
    {
        hookThreadId = GetCurrentThreadId();
        using var process = Process.GetCurrentProcess();
        using var module = process.MainModule;
        var moduleHandle = GetModuleHandle(module?.ModuleName);
        keyboardHook = SetWindowsHookEx(WhKeyboardLl, keyboardProc, moduleHandle, 0);
        mouseHook = SetWindowsHookEx(WhMouseLl, mouseProc, moduleHandle, 0);
        if (keyboardHook == 0 || mouseHook == 0)
        {
            hookError = new Win32Exception(
                Marshal.GetLastWin32Error(),
                "Windows rejected the global input hooks.");
            hookStarted.Set();
            return;
        }
        hookStarted.Set();
        while (GetMessage(out var message, 0, 0, 0) > 0)
        {
            TranslateMessage(ref message);
            DispatchMessage(ref message);
        }
    }

    private nint KeyboardHook(int code, nuint message, nint data)
    {
        if (code == HcAction)
        {
            var info = Marshal.PtrToStructure<KbdLlHookStruct>(data);
            if ((info.Flags & LlkfInjected) == 0 && info.ExtraInfo != Marker)
                LocalInput?.Invoke(new LocalInputEvent("keyboard", Environment.TickCount64));
        }
        return CallNextHookEx(keyboardHook, code, message, data);
    }

    private nint MouseHook(int code, nuint message, nint data)
    {
        if (code == HcAction)
        {
            var info = Marshal.PtrToStructure<MsLlHookStruct>(data);
            if ((info.Flags & LlmhfInjected) == 0 && info.ExtraInfo != Marker)
            {
                var now = Environment.TickCount64;
                if (now - Interlocked.Read(ref lastMouseSignal) >= 8)
                {
                    Interlocked.Exchange(ref lastMouseSignal, now);
                    LocalInput?.Invoke(new LocalInputEvent("mouse", now));
                }
            }
        }
        return CallNextHookEx(mouseHook, code, message, data);
    }

    private void MovePointer(int dx, int dy)
    {
        dx = Math.Clamp(dx, -4096, 4096);
        dy = Math.Clamp(dy, -4096, 4096);
        SendMouse(dx, dy, 0, MouseEventFlags.Move);
    }

    private void MouseButton(string button, bool down)
    {
        if (down)
        {
            if (heldButtons.TryAdd(button, true)) SendMouseButton(button, true);
        }
        else if (heldButtons.TryRemove(button, out _))
        {
            SendMouseButton(button, false);
        }
    }

    private void SendMouseButton(string button, bool down)
    {
        var flags = (button, down) switch
        {
            ("left", true) => MouseEventFlags.LeftDown,
            ("left", false) => MouseEventFlags.LeftUp,
            ("right", true) => MouseEventFlags.RightDown,
            ("right", false) => MouseEventFlags.RightUp,
            ("middle", true) => MouseEventFlags.MiddleDown,
            ("middle", false) => MouseEventFlags.MiddleUp,
            _ => MouseEventFlags.None
        };
        if (flags != 0) SendMouse(0, 0, 0, flags);
    }

    private void Wheel(double deltaX, double deltaY)
    {
        if (Math.Abs(deltaY) >= 1)
            SendMouse(0, 0, unchecked((uint)-(int)Math.Clamp(deltaY, -1200, 1200)), MouseEventFlags.Wheel);
        if (Math.Abs(deltaX) >= 1)
            SendMouse(0, 0, unchecked((uint)(int)Math.Clamp(deltaX, -1200, 1200)), MouseEventFlags.HWheel);
    }

    private void Key(string code, bool down, bool repeat)
    {
        if (!DomCodeMap.TryGetValue(code, out var virtualKey)) return;
        var scanCode = code switch
        {
            "ShiftLeft" => (ushort)0x2A,
            "ShiftRight" => (ushort)0x36,
            _ => (ushort)MapVirtualKey(virtualKey, 0)
        };
        if (scanCode == 0) return;
        if (down)
        {
            if (heldKeys.TryAdd(scanCode, true) || repeat)
                SendKeyboard(scanCode, true, IsExtended(code));
        }
        else if (heldKeys.TryRemove(scanCode, out _))
        {
            SendKeyboard(scanCode, false, IsExtended(code));
        }
    }

    private static bool IsExtended(string code) =>
        code is "ArrowUp" or "ArrowDown" or "ArrowLeft" or "ArrowRight"
            or "Insert" or "Delete" or "Home" or "End" or "PageUp" or "PageDown"
            or "NumpadEnter" or "ControlRight" or "AltRight";

    private static void SendKeyboard(ushort scanCode, bool down, bool extended = false)
    {
        var flags = KeyboardEventFlags.ScanCode;
        if (!down) flags |= KeyboardEventFlags.KeyUp;
        if (extended) flags |= KeyboardEventFlags.ExtendedKey;
        var input = new Input
        {
            Type = InputType.Keyboard,
            Data = new InputUnion
            {
                Keyboard = new KeyboardInput
                {
                    Scan = scanCode,
                    Flags = flags,
                    ExtraInfo = Marker
                }
            }
        };
        SendOne(input);
    }

    private static void SendMouse(int dx, int dy, uint data, MouseEventFlags flags)
    {
        var input = new Input
        {
            Type = InputType.Mouse,
            Data = new InputUnion
            {
                Mouse = new MouseInput
                {
                    Dx = dx,
                    Dy = dy,
                    MouseData = data,
                    Flags = flags,
                    ExtraInfo = Marker
                }
            }
        };
        SendOne(input);
    }

    private static void SendOne(Input input)
    {
        if (SendInput(1, [input], Marshal.SizeOf<Input>()) != 1)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows rejected injected input.");
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        ReleaseAll();
        if (keyboardHook != 0) UnhookWindowsHookEx(keyboardHook);
        if (mouseHook != 0) UnhookWindowsHookEx(mouseHook);
        if (hookThreadId != 0) PostThreadMessage(hookThreadId, WmQuit, 0, 0);
        hookThread?.Join(TimeSpan.FromSeconds(1));
        hookStarted.Dispose();
    }

    private static readonly IReadOnlyDictionary<string, uint> DomCodeMap =
        new Dictionary<string, uint>(StringComparer.Ordinal)
        {
            ["Backspace"] = 0x08, ["Tab"] = 0x09, ["Enter"] = 0x0D,
            ["ShiftLeft"] = 0x10, ["ShiftRight"] = 0x10,
            ["ControlLeft"] = 0x11, ["ControlRight"] = 0x11,
            ["AltLeft"] = 0x12, ["AltRight"] = 0x12, ["Pause"] = 0x13,
            ["CapsLock"] = 0x14, ["Escape"] = 0x1B, ["Space"] = 0x20,
            ["PageUp"] = 0x21, ["PageDown"] = 0x22, ["End"] = 0x23,
            ["Home"] = 0x24, ["ArrowLeft"] = 0x25, ["ArrowUp"] = 0x26,
            ["ArrowRight"] = 0x27, ["ArrowDown"] = 0x28,
            ["Insert"] = 0x2D, ["Delete"] = 0x2E,
            ["Digit0"] = 0x30, ["Digit1"] = 0x31, ["Digit2"] = 0x32,
            ["Digit3"] = 0x33, ["Digit4"] = 0x34, ["Digit5"] = 0x35,
            ["Digit6"] = 0x36, ["Digit7"] = 0x37, ["Digit8"] = 0x38, ["Digit9"] = 0x39,
            ["KeyA"] = 0x41, ["KeyB"] = 0x42, ["KeyC"] = 0x43, ["KeyD"] = 0x44,
            ["KeyE"] = 0x45, ["KeyF"] = 0x46, ["KeyG"] = 0x47, ["KeyH"] = 0x48,
            ["KeyI"] = 0x49, ["KeyJ"] = 0x4A, ["KeyK"] = 0x4B, ["KeyL"] = 0x4C,
            ["KeyM"] = 0x4D, ["KeyN"] = 0x4E, ["KeyO"] = 0x4F, ["KeyP"] = 0x50,
            ["KeyQ"] = 0x51, ["KeyR"] = 0x52, ["KeyS"] = 0x53, ["KeyT"] = 0x54,
            ["KeyU"] = 0x55, ["KeyV"] = 0x56, ["KeyW"] = 0x57, ["KeyX"] = 0x58,
            ["KeyY"] = 0x59, ["KeyZ"] = 0x5A,
            ["MetaLeft"] = 0x5B, ["MetaRight"] = 0x5C,
            ["Numpad0"] = 0x60, ["Numpad1"] = 0x61, ["Numpad2"] = 0x62,
            ["Numpad3"] = 0x63, ["Numpad4"] = 0x64, ["Numpad5"] = 0x65,
            ["Numpad6"] = 0x66, ["Numpad7"] = 0x67, ["Numpad8"] = 0x68,
            ["Numpad9"] = 0x69, ["NumpadMultiply"] = 0x6A, ["NumpadAdd"] = 0x6B,
            ["NumpadSubtract"] = 0x6D, ["NumpadDecimal"] = 0x6E, ["NumpadDivide"] = 0x6F,
            ["F1"] = 0x70, ["F2"] = 0x71, ["F3"] = 0x72, ["F4"] = 0x73,
            ["F5"] = 0x74, ["F6"] = 0x75, ["F7"] = 0x76, ["F8"] = 0x77,
            ["F9"] = 0x78, ["F10"] = 0x79, ["F11"] = 0x7A, ["F12"] = 0x7B,
            ["NumLock"] = 0x90, ["ScrollLock"] = 0x91,
            ["Semicolon"] = 0xBA, ["Equal"] = 0xBB, ["Comma"] = 0xBC,
            ["Minus"] = 0xBD, ["Period"] = 0xBE, ["Slash"] = 0xBF,
            ["Backquote"] = 0xC0, ["BracketLeft"] = 0xDB,
            ["Backslash"] = 0xDC, ["BracketRight"] = 0xDD, ["Quote"] = 0xDE
        };

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWindowsHookEx(int idHook, HookProc callback, nint module, uint threadId);
    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(nint hook);
    [DllImport("user32.dll")]
    private static extern nint CallNextHookEx(nint hook, int code, nuint message, nint data);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out Message message, nint window, uint min, uint max);
    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref Message message);
    [DllImport("user32.dll")]
    private static extern nint DispatchMessage(ref Message message);
    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint threadId, uint message, nuint wParam, nint lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern nint GetModuleHandle(string? moduleName);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, [In] Input[] inputs, int size);
    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint code, uint mapType);

    private delegate nint HookProc(int code, nuint message, nint data);

    [StructLayout(LayoutKind.Sequential)]
    private struct KbdLlHookStruct
    {
        public uint VirtualKey;
        public uint ScanCode;
        public uint Flags;
        public uint Time;
        public nuint ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MsLlHookStruct
    {
        public Point Point;
        public uint MouseData;
        public uint Flags;
        public uint Time;
        public nuint ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Message
    {
        public nint Window;
        public uint Value;
        public nuint WParam;
        public nint LParam;
        public uint Time;
        public Point Point;
        public uint Private;
    }

    private enum InputType : uint { Mouse = 0, Keyboard = 1 }
    [Flags] private enum KeyboardEventFlags : uint
    {
        ExtendedKey = 0x0001, KeyUp = 0x0002, ScanCode = 0x0008
    }
    [Flags] private enum MouseEventFlags : uint
    {
        None = 0, Move = 0x0001, LeftDown = 0x0002, LeftUp = 0x0004,
        RightDown = 0x0008, RightUp = 0x0010,
        MiddleDown = 0x0020, MiddleUp = 0x0040,
        Wheel = 0x0800, HWheel = 0x1000
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        public InputType Type;
        public InputUnion Data;
    }
    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MouseInput Mouse;
        [FieldOffset(0)] public KeyboardInput Keyboard;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int Dx;
        public int Dy;
        public uint MouseData;
        public MouseEventFlags Flags;
        public uint Time;
        public nuint ExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        public ushort VirtualKey;
        public ushort Scan;
        public KeyboardEventFlags Flags;
        public uint Time;
        public nuint ExtraInfo;
    }
}

internal readonly record struct LocalInputEvent(string Device, long At);
