import { NextResponse } from "next/server";
import { requireSapPrivilegedApi } from "@/lib/sap/requireSapPrivilegedApi";
import { resolveReadClient } from "@/shared/infrastructure/http/resolveReadClient";

export async function GET(request: Request) {
  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const { client: supabase } = resolveReadClient(auth.supabase);
  const { searchParams } = new URL(request.url);
  const limit = parseInt(searchParams.get("limit") || "50");

  try {
    const { data, error } = await supabase
      .from("sap_uploads")
      .select(`
        *,
        sap_validation_sessions(id, estado, activa, fecha_inicio, fecha_fin)
      `)
      .order("fecha", { ascending: false })
      .limit(limit);

    if (error) throw error;

    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error";
    console.error("Error fetching SAP history:", error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
