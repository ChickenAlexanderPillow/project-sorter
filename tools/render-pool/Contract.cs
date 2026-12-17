using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Pepper.RenderPool;

static partial class Contract
{
    public const string Schema = "pepper.render-pool/v1";
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        PropertyNameCaseInsensitive = false
    };

    [GeneratedRegex(@"\A[a-f0-9]{32}\z")]
    private static partial Regex Uuid();
    [GeneratedRegex(@"\A[a-f0-9]{64}\z")]
    private static partial Regex Digest();
    [GeneratedRegex(@"\A[a-z0-9][a-z0-9_-]{0,62}\z")]
    private static partial Regex Name();

    public static string Id() => Guid.NewGuid().ToString("N");
    public static bool IsId(string? value) => value is not null && Uuid().IsMatch(value);
    public static bool IsHash(string? value) => value is not null && Digest().IsMatch(value);
    public static bool IsName(string? value) => value is not null && Name().IsMatch(value) &&
        value is not ("con" or "prn" or "aux" or "nul") &&
        !(value.Length == 4 && (value.StartsWith("com", StringComparison.Ordinal) ||
            value.StartsWith("lpt", StringComparison.Ordinal)) && value[3] is >= '0' and <= '9');
    public static string Hash(ReadOnlySpan<byte> bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    public static string Hash(string value) => Hash(Encoding.UTF8.GetBytes(value));
    public static byte[] Encode<T>(T value) => JsonSerializer.SerializeToUtf8Bytes(value, Json);
    public static T Decode<T>(ReadOnlySpan<byte> value) =>
        JsonSerializer.Deserialize<T>(value, Json) ?? throw new InvalidDataException("Empty record");

    public static void Require(bool condition, string reason)
    {
        if (!condition) throw new InvalidDataException(reason);
    }

    public static string JobKey(string workspace, Candidate source) =>
        Hash(string.Join('\n', workspace, "approval.review", source.SourceId, source.ExportId,
            source.Fingerprint, source.RefreshId ?? ""));

}
record Profile(string Workspace, string Location, string WorkerId, int BeatMs, int PollMs, int StabilityMs);
record Candidate(string Schema, string Workspace, string SourceId, string ExportId, string? RefreshId,
    string Fingerprint, string Alias);
record Owner(string WorkerId, string SessionId, int Generation, string AttemptId);
record Metrics(double? Cpu, double? Encoder, int? FreeMiB, string Origin, string? Reason);
record Command(string Schema, string Workspace, string Id, string Action, string? WorkerId = null,
    string? SessionId = null, string? JobId = null, int? ExpectedGeneration = null, int? Priority = null,
    string? PreferredWorker = null);
record CommandAck(Command Command, string Actor, string Authority, string Outcome);
record WorkerStatus(string WorkerId, string Role, string Name, string SessionId, string Version, string Capability,
    long Sequence, DateTimeOffset ObservedUtc, Metrics Load, string Adobe, string AdobeOrigin, bool Paused, bool Draining,
    string? JobId, string Stage, int Progress);
record Entry(string Schema, string Workspace, long Sequence, DateTimeOffset RecordedUtc, string Kind,
    string? JobId = null, Candidate? Source = null, Owner? Owner = null, string? ParentAttempt = null,
    string? ResultHash = null, string? Reason = null, WorkerStatus? Worker = null, CommandAck? Ack = null, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Detail = null);
record Envelope(string Sha256, JsonElement Data);
record WorkerView(WorkerStatus Status, string Availability, bool Paused, bool Draining);
record JobView(string Id, string Kind, string SourceId, string ExportId, string? RefreshId, string Fingerprint,
    string[] Aliases, string State, long EnqueueSequence, int Priority, string? PreferredWorker, Owner? Owner,
    string? Result, string? ResultHash, string? Reason, string? WaitingReason, string? Stage, int Progress);
record StatusView(string Schema, string Workspace, string WorkerId, string SessionId, bool Available,
    string? Reason, long Through, Metrics Hardware, string ObservedAdobe, string ObservedAdobeOrigin,
    WorkerView[] Workers, JobView[] Jobs, CommandAck[] Acknowledgements);
