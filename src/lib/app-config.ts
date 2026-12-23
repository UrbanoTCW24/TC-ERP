const runtimeProfile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE?.trim() ?? "";
const isolatedSupabaseUrl = process.env.ISOLATED_SUPABASE_URL?.trim().replace(/\/$/, "") ?? "";
const explicitSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
const supabaseProjectRef = process.env.NEXT_PUBLIC_SUPABASE_PROJECT_REF?.trim() ?? "";

function isRemoteCloudSupabaseUrl(url: string): boolean {
  const u = url.toLowerCase();
  if (!u) return false;
  if (u.includes("127.0.0.1") || u.includes("localhost")) return false;
  return u.includes(".supabase.co");
}

const isolatedQaProfiles =
  runtimeProfile === "isolated-qa" || runtimeProfile === "isolated-cac-qa";

/** dev:isolated / dev:cac-isolated — evitar que .env.local productivo gane sobre stack local. */
const useIsolatedStack =
  isolatedQaProfiles ||
  (isolatedSupabaseUrl.startsWith("http://127.0.0.1:") &&
    isRemoteCloudSupabaseUrl(explicitSupabaseUrl));

const supabaseAnonKey = useIsolatedStack
  ? process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    ""
  : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";

const supabaseUrl = useIsolatedStack && isolatedSupabaseUrl
  ? isolatedSupabaseUrl
  : explicitSupabaseUrl ||
    (supabaseProjectRef ? `https://${supabaseProjectRef}.supabase.co` : "");

export const appConfig = {
  runtimeProfile: runtimeProfile || "default",
  supabase: {
    projectRef: supabaseProjectRef,
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
    configured: Boolean(supabaseUrl && supabaseAnonKey),
    useIsolatedStack,
  },
} as const;
