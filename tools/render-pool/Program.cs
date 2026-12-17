using Pepper.RenderPool;
using System.Text.Json;

if (OperatingSystem.IsWindows() && args is ["--managed", var root, var local, var id] &&
    Console.IsInputRedirected && Console.IsOutputRedirected && Contract.IsId(id))
{
    try { return await Worker.Serve(root, local, id); }
    catch (Exception e) { Console.Error.WriteLine(e.GetType().Name); return 3; }
}

if (!OperatingSystem.IsWindows() || args is not ["--check-disabled"] || !Console.IsOutputRedirected)
    return 2;

using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
var hardware = new Hardware();
var sampling = hardware.Run(timeout.Token);
try
{
    while (hardware.Current.SampledAt == 0 && !sampling.IsCompleted)
        await Task.Delay(100, timeout.Token);
}
catch (OperationCanceledException) { }
finally
{
    await timeout.CancelAsync();
    try { await sampling; }
    catch (OperationCanceledException) { }
}
Console.WriteLine(JsonSerializer.Serialize(new { enabled = false, hardware = hardware.Current }, Contract.Json));
return 0;
