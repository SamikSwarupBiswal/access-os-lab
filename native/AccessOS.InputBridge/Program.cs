using System.Text.Json;
using AccessOS.InputBridge;

if (!OperatingSystem.IsWindows())
{
    Console.Error.WriteLine("AccessOS.InputBridge requires Windows.");
    return 1;
}

using var bridge = new WindowsInputBridge();
bridge.LocalInput += input => BridgeOutput.Write(new
{
    type = "localInput",
    device = input.Device,
    at = input.At
});

bridge.Start();
BridgeOutput.Write(new { type = "ready" });

string? line;
while ((line = await Console.In.ReadLineAsync()) is not null)
{
    try
    {
        using var document = JsonDocument.Parse(line);
        var root = document.RootElement;
        var type = root.GetProperty("type").GetString();
        if (type == "shutdown") break;
        bridge.HandleCommand(root);
    }
    catch (Exception exception)
    {
        BridgeOutput.Write(new { type = "error", message = exception.Message });
    }
}

bridge.ReleaseAll();
return 0;

internal static class BridgeOutput
{
    private static readonly object Gate = new();
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static void Write<T>(T value)
    {
        lock (Gate)
        {
            Console.Out.WriteLine(JsonSerializer.Serialize(value, Options));
            Console.Out.Flush();
        }
    }
}
