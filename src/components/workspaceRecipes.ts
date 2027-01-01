import type {
  WorkspaceChoice,
  WorkspaceClientType,
  WorkspaceConfig,
  WorkspaceOutput,
  WorkspaceProfile,
} from "./workspaceTypes";

export const WORKSPACE_OUTPUTS = [
  { id: "premiere", title: "Premiere project", description: "Copy a Premiere project into the edit folder." },
  { id: "seasons", title: "Seasons", description: "Place clients under SEASON folders." },
  { id: "booking", title: "Booking", description: "Ask Paid or Sponsored when creating a client." },
  { id: "interview_choice", title: "Interview choice", description: "Ask a named choice such as Video call or In person." },
  { id: "studio_session", title: "Studio session", description: "Offer a Restream session for matching clients." },
  { id: "approval", title: "Approval", description: "Make a watermarked approval copy." },
  { id: "clips", title: "Clips", description: "Publish clips from the clips folder." },
  { id: "final", title: "Final", description: "Publish into the final folder." },
  { id: "thumbnail", title: "Thumbnail", description: "Open the thumbnail editor and worker." },
  { id: "delivery_copy", title: "Delivery copy", description: "Write titles, descriptions, and chapters." },
  { id: "social", title: "Social", description: "Mark this type as social work." },
  { id: "reporting", title: "Reporting", description: "Mark this type as analysis work." },
] as const;

export type WorkspaceOutputId = (typeof WORKSPACE_OUTPUTS)[number]["id"];

const HUDDLE_SUFFIXES = ["EXHIBITOR", "HUDDLE", "PRODUCT", "MARIYAMEETS", "SOCIAL", "REPORT"];

export function folderSuffix(type?: WorkspaceClientType | null, fallbackId?: string | null): string {
  const suffix = type?.folderSuffix?.trim() || type?.id || fallbackId || "";
  return suffix.toUpperCase();
}

export function configuredSuffixes(config?: WorkspaceConfig | null): string[] {
  const suffixes = (config?.clientTypes ?? [])
    .map((type) => folderSuffix(type))
    .filter(Boolean);
  const unique = [...new Set(suffixes.length ? suffixes : HUDDLE_SUFFIXES)];
  return unique.sort((left, right) => right.length - left.length || left.localeCompare(right));
}

export function typeByIdOrSuffix(
  config: WorkspaceConfig | null | undefined,
  typeId?: string | null,
  folderName?: string | null,
): WorkspaceClientType | undefined {
  const types = config?.clientTypes ?? [];
  const id = typeId?.trim().toLowerCase();
  if (id) {
    const match = types.find((type) => type.id.toLowerCase() === id || folderSuffix(type).toLowerCase() === id);
    if (match) return match;
  }
  const name = folderName?.trim().replace(/\s+/g, "_") ?? "";
  const upper = name.toUpperCase();
  for (const suffix of configuredSuffixes(config)) {
    if (upper.endsWith(`_${suffix}`)) {
      return types.find((type) => folderSuffix(type) === suffix);
    }
  }
  return undefined;
}

export function outputEnabled(type: WorkspaceClientType | undefined, outputId: string): boolean {
  if (!type) return false;
  if (type.outputs && Object.keys(type.outputs).length > 0) {
    return Boolean(type.outputs[outputId]?.enabled);
  }
  const output = type.outputs?.[outputId];
  if (output) return Boolean(output.enabled);
  if (outputId === "premiere") return type.features.includes("premiere_project");
  if (outputId === "seasons") return type.features.includes("seasons");
  if (outputId === "social") return type.features.includes("social_project");
  if (outputId === "reporting") return type.features.includes("reporting");
  const id = type.id.toLowerCase();
  if (outputId === "booking" || outputId === "interview_choice" || outputId === "studio_session") return id === "huddle";
  if (outputId === "approval" || outputId === "thumbnail" || outputId === "delivery_copy") {
    return id === "huddle" || id === "exhibitor" || id === "product";
  }
  if (outputId === "clips") return id !== "report";
  if (outputId === "final") return true;
  return false;
}

export function profileOutputEnabled(
  profile: WorkspaceProfile | null | undefined,
  type: WorkspaceClientType | undefined,
  outputId: string,
): boolean {
  const override = profile?.outputOverrides?.[outputId];
  if (override) return Boolean(override.enabled);
  return outputEnabled(type, outputId);
}

export function approvalsEnabled(
  config: WorkspaceConfig | null | undefined,
  profile: WorkspaceProfile | null | undefined,
  typeId?: string | null,
  folderName?: string | null,
): boolean {
  if (!config) {
    const token = (typeId || folderName?.split("_").pop() || "").toUpperCase();
    return ["HUDDLE", "EXHIBITOR", "PRODUCT"].includes(token);
  }
  return profileOutputEnabled(profile, typeByIdOrSuffix(config, typeId, folderName), "approval");
}

export function interviewChoice(type?: WorkspaceClientType | null): WorkspaceChoice | undefined {
  if (!type || !outputEnabled(type, "interview_choice")) return undefined;
  const choiceId = type.outputs?.interview_choice?.choiceId;
  return type.choices?.find((choice) => choice.id === choiceId) ?? type.choices?.[0];
}

export function choiceStoredValue(option: { id: string; storedValue?: string | null }): string {
  return option.storedValue?.trim() || option.id;
}

export function studioSessionApplies(type: WorkspaceClientType | undefined, storedChoice?: string | null): boolean {
  if (!type) return storedChoice === "VIDEO_CALL";
  if (!outputEnabled(type, "studio_session")) {
    return type.id.toLowerCase() === "huddle" && storedChoice === "VIDEO_CALL" && !type.outputs;
  }
  const applies = type.outputs?.studio_session?.appliesTo;
  if (!applies) return true;
  const choice = type.choices?.find((item) => item.id === applies.choiceId);
  if (!choice || !storedChoice) return false;
  return choice.options.some((option) =>
    applies.optionIds.includes(option.id)
    && (option.id.toLowerCase() === storedChoice.toLowerCase()
      || choiceStoredValue(option).toLowerCase() === storedChoice.toLowerCase()),
  );
}

export function deriveFeatures(type: WorkspaceClientType): WorkspaceClientType {
  const features: string[] = [];
  if (outputEnabled(type, "premiere")) features.push("premiere_project");
  if (outputEnabled(type, "seasons")) features.push("seasons");
  if (outputEnabled(type, "social")) features.push("social_project");
  if (outputEnabled(type, "reporting")) features.push("reporting");
  const featureOptions: Record<string, string[]> = {};
  const premiere = type.outputs?.premiere;
  if (outputEnabled(type, "premiere") && ((premiere?.templateByChoice && Object.keys(premiere.templateByChoice).length > 1) || (type.featureOptions.premiere_project?.length ?? 0) > 1)) {
    featureOptions.premiere_project = ["standard", "video_call"];
  }
  if (outputEnabled(type, "seasons")) featureOptions.seasons = ["enabled"];
  return { ...type, features, featureOptions };
}

export function setTypeOutput(type: WorkspaceClientType, outputId: string, enabled: boolean): WorkspaceClientType {
  const outputs = { ...(type.outputs ?? {}) };
  const current = outputs[outputId] ?? { enabled: false };
  outputs[outputId] = { ...current, enabled };
  let choices = [...(type.choices ?? [])];
  if (outputId === "interview_choice" && enabled && choices.length === 0) {
    choices = [{
      id: "interview",
      name: "Interview type",
      options: [
        { id: "physical", name: "In person", storedValue: "PHYSICAL" },
        { id: "video_call", name: "Video call", storedValue: "VIDEO_CALL" },
      ],
    }];
    outputs.interview_choice = { ...outputs.interview_choice, enabled: true, choiceId: "interview" };
  }
  return deriveFeatures({ ...type, outputs, choices });
}

export function enabledOutputTitles(type: WorkspaceClientType | undefined): string[] {
  return WORKSPACE_OUTPUTS.filter((item) => outputEnabled(type, item.id)).map((item) => item.title);
}

export function creationPreview(type: WorkspaceClientType | undefined): string {
  if (!type) return "Choose a client type to preview questions and outputs.";
  const questions = [
    outputEnabled(type, "seasons") ? "season" : "",
    interviewChoice(type)?.name ?? "",
    outputEnabled(type, "booking") ? "booking" : "",
  ].filter(Boolean);
  const outputs = enabledOutputTitles(type);
  const questionText = questions.length ? `asks for ${questions.join(", ")}` : "asks for no extra questions";
  const outputText = outputs.length ? `produces ${outputs.join(", ")}` : "produces no listed outputs";
  return `A ${type.name} client ${questionText} and ${outputText}.`;
}

export function emptyOutput(): WorkspaceOutput {
  return { enabled: false };
}
