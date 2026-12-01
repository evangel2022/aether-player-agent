using System.Text.Json;
using System.Text.Json.Serialization;

namespace AetherPlayer.Host.Messaging;

/// <summary>
/// Wire format for every UI <->host message.
///
/// Design constraints (P1-1-HOST-001 section 6):
///  - explicit schema version on every message;
///  - explicit message type;
///  - unknown types are rejected, never ignored silently;
///  - no message can execute a process, touch the filesystem, or leak environment
///    information --the dispatcher only knows the handlers registered below.
/// </summary>
public sealed class HostMessage
{
    public const int CurrentVersion = 1;

    [JsonPropertyName("v")]
    public int Version { get; set; }

    [JsonPropertyName("type")]
    public string? Type { get; set; }

    /// <summary>Opaque payload; validated by each handler, never deserialised generically.</summary>
    [JsonPropertyName("payload")]
    public JsonElement? Payload { get; set; }
}

public sealed class HostResponse
{
    [JsonPropertyName("v")]
    public int Version { get; init; } = HostMessage.CurrentVersion;

    [JsonPropertyName("type")]
    public required string Type { get; init; }

    /// <summary>
    /// False for rejected requests. A rejection always carries a stable machine code so
    /// the UI can branch on it instead of parsing prose.
    /// </summary>
    [JsonPropertyName("ok")]
    public bool Ok { get; init; } = true;

    [JsonPropertyName("code")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Code { get; init; }

    [JsonPropertyName("message")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Message { get; init; }

    [JsonPropertyName("payload")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public object? Payload { get; init; }
}

/// <summary>Stable error codes shared with the UI and the automated tests.</summary>
public static class HostErrorCodes
{
    public const string MalformedJson = "MALFORMED_JSON";
    public const string UnsupportedVersion = "UNSUPPORTED_PROTOCOL_VERSION";
    public const string MissingType = "MISSING_TYPE";
    public const string UnknownType = "UNKNOWN_MESSAGE_TYPE";
    public const string InvalidPayload = "INVALID_PAYLOAD";
    public const string EngineNotConnected = "ENGINE_NOT_CONNECTED";
    public const string InternalError = "INTERNAL_ERROR";
    public const string FileNotFound = "FILE_NOT_FOUND";
    public const string NotImplementedInThisStage = "NOT_IMPLEMENTED_IN_THIS_STAGE";
    public const string EngineDependencyNotConfigured = "ENGINE_DEPENDENCY_NOT_CONFIGURED";
    public const string NoMediaLoaded = "NO_MEDIA_LOADED";
}
