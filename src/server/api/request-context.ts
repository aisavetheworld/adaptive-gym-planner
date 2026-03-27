export function getRequestUserId(request: Request): string | null {
  const fromHeader = request.headers.get("x-user-id")?.trim();
  if (fromHeader) {
    return fromHeader;
  }

  if (process.env.NODE_ENV !== "production") {
    const fromEnv = process.env.DEV_USER_ID?.trim();
    if (fromEnv) {
      return fromEnv;
    }
  }

  return null;
}
