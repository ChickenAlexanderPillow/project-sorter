export type FrameIoConfig = {
  clientId: string;
  scopes: string;
  accountId: string;
  projectId: string;
};

const present = (value: string | undefined | null) => Boolean(value?.trim());

/** Adobe OAuth identifiers are saved; Frame.io can be connected from Settings. */
export function frameIoCredentialsConfigured(
  config: Pick<FrameIoConfig, "clientId" | "scopes"> | null | undefined,
): boolean {
  return Boolean(config && present(config.clientId) && present(config.scopes));
}

/**
 * Frame.io review delivery is available only when credentials and a destination
 * account/project are all saved. Any account is allowed; a workplace account is
 * not required.
 */
export function frameIoConfigured(config: FrameIoConfig | null | undefined): boolean {
  return Boolean(
    config
      && frameIoCredentialsConfigured(config)
      && present(config.accountId)
      && present(config.projectId),
  );
}
