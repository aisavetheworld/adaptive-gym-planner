import "dotenv/config";
import dns from "node:dns/promises";
import net from "node:net";

type Severity = "error" | "warn" | "info";

type Finding = {
  severity: Severity;
  message: string;
};

type ParsedDbUrl = {
  key: "DATABASE_URL" | "DIRECT_URL";
  raw: string;
  url: URL;
};

const URL_KEYS: Array<"DATABASE_URL" | "DIRECT_URL"> = ["DATABASE_URL", "DIRECT_URL"];
const PLACEHOLDER_TOKENS = [
  "<db-password>",
  "<your-password>",
  "<project-ref>",
  "[YOUR-PASSWORD]",
];

async function main() {
  const findings: Finding[] = [];
  const parsedUrls: ParsedDbUrl[] = [];

  for (const key of URL_KEYS) {
    const raw = process.env[key]?.trim();
    if (!raw) {
      if (key === "DATABASE_URL") {
        findings.push({
          severity: "error",
          message: `${key} is missing.`,
        });
      } else {
        findings.push({
          severity: "warn",
          message: `${key} is not set (optional).`,
        });
      }
      continue;
    }

    const placeholder = PLACEHOLDER_TOKENS.find((token) => raw.includes(token));
    if (placeholder) {
      findings.push({
        severity: "error",
        message: `${key} still contains placeholder token ${placeholder}.`,
      });
      continue;
    }

    let url: URL;
    try {
      url = new URL(raw);
    } catch (error) {
      findings.push({
        severity: "error",
        message: `${key} is not a valid URL. (${toErrorText(error)})`,
      });
      continue;
    }

    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
      findings.push({
        severity: "error",
        message: `${key} must use postgres/postgresql protocol.`,
      });
    }

    if (!url.username) {
      findings.push({
        severity: "error",
        message: `${key} has empty username.`,
      });
    }

    if (!url.password) {
      findings.push({
        severity: "error",
        message: `${key} has empty password.`,
      });
    }

    if (url.hostname.includes("pooler.supabase.com")) {
      if (url.searchParams.get("sslmode") !== "require") {
        findings.push({
          severity: "warn",
          message: `${key} pooler URL should include sslmode=require.`,
        });
      }
      if (url.searchParams.get("pgbouncer") !== "true") {
        findings.push({
          severity: "warn",
          message: `${key} pooler URL should include pgbouncer=true for Prisma runtime stability.`,
        });
      }
      if (!url.searchParams.get("connection_limit")) {
        findings.push({
          severity: "warn",
          message: `${key} pooler URL should include connection_limit (recommended 3-10 for local/dev).`,
        });
      } else {
        const limit = Number(url.searchParams.get("connection_limit"));
        if (Number.isFinite(limit) && limit < 3) {
          findings.push({
            severity: "warn",
            message: `${key} connection_limit=${limit} may cause pool timeouts in Next.js dev. Recommended 3-10.`,
          });
        }
      }

      if (!url.searchParams.get("pool_timeout")) {
        findings.push({
          severity: "warn",
          message: `${key} pooler URL should include pool_timeout (recommended >= 20 seconds for dev).`,
        });
      }
    }

    if (url.hostname.startsWith("db.") && url.hostname.endsWith(".supabase.co")) {
      findings.push({
        severity: "warn",
        message: `${key} uses direct Supabase host. If you see frequent P1001, prefer pooler host for app runtime.`,
      });
    }

    parsedUrls.push({ key, raw, url });
  }

  for (const item of parsedUrls) {
    const host = item.url.hostname;
    const port = item.url.port ? Number(item.url.port) : 5432;
    const connectivitySeverity: Severity = item.key === "DATABASE_URL" ? "error" : "warn";

    const dnsResult = await resolveHost(host);
    if (!dnsResult.hasAny) {
      findings.push({
        severity: connectivitySeverity,
        message: `${item.key} host has no DNS A/AAAA result: ${host}.`,
      });
    } else {
      if (!dnsResult.hasA) {
        findings.push({
          severity: "warn",
          message: `${item.key} host has no IPv4 A record (${host}). IPv6-only resolution may be unstable on some networks.`,
        });
      }
      if (!dnsResult.hasAAAA) {
        findings.push({
          severity: "info",
          message: `${item.key} host has no IPv6 AAAA record (${host}).`,
        });
      }
    }

    const tcpReachable = await testTcpReachability(host, port, 3500);
    if (!tcpReachable.ok) {
      findings.push({
        severity: connectivitySeverity,
        message: `${item.key} TCP connect failed (${host}:${port}). ${tcpReachable.error ?? "unknown error"}`,
      });
    }
  }

  printSummary(parsedUrls, findings);

  const hasError = findings.some((item) => item.severity === "error");
  if (hasError) {
    process.exitCode = 1;
  }
}

function printSummary(parsedUrls: ParsedDbUrl[], findings: Finding[]) {
  console.log("DB_ENV_CHECK");
  if (parsedUrls.length === 0) {
    console.log("- No DB URL found.");
  } else {
    for (const item of parsedUrls) {
      console.log(`- ${item.key}: ${maskUrl(item.url)}`);
    }
  }

  if (findings.length === 0) {
    console.log("DB_ENV_CHECK_OK");
    return;
  }

  for (const finding of findings) {
    const prefix =
      finding.severity === "error" ? "[ERROR]" : finding.severity === "warn" ? "[WARN]" : "[INFO]";
    console.log(`${prefix} ${finding.message}`);
  }

  const errors = findings.filter((item) => item.severity === "error").length;
  const warns = findings.filter((item) => item.severity === "warn").length;
  console.log(`DB_ENV_CHECK_${errors > 0 ? "FAIL" : "OK"} (errors=${errors}, warns=${warns})`);
}

function maskUrl(url: URL): string {
  const masked = new URL(url.toString());
  masked.password = "***";
  return masked.toString();
}

async function resolveHost(hostname: string): Promise<{
  hasA: boolean;
  hasAAAA: boolean;
  hasAny: boolean;
}> {
  let hasA = false;
  let hasAAAA = false;

  try {
    const a = await dns.resolve4(hostname);
    hasA = a.length > 0;
  } catch {
    hasA = false;
  }

  try {
    const aaaa = await dns.resolve6(hostname);
    hasAAAA = aaaa.length > 0;
  } catch {
    hasAAAA = false;
  }

  return {
    hasA,
    hasAAAA,
    hasAny: hasA || hasAAAA,
  };
}

async function testTcpReachability(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (result: { ok: boolean; error?: string }) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.on("connect", () => finish({ ok: true }));
    socket.on("timeout", () => finish({ ok: false, error: `timeout after ${timeoutMs}ms` }));
    socket.on("error", (error) => finish({ ok: false, error: toErrorText(error) }));
  });
}

function toErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

void main();
