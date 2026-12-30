import { NextResponse } from "next/server";
import { runBankGuaranteeDaily } from "@/lib/bank-guarantee-daily-server";

/**
 * The Bank Guarantee module's daily job (Cloud Scheduler, `CRON_SECRET`): expiry and claim-period
 * reminders, what has waited too long, and limit reservations that have run out. Settings ›
 * Reminders says who is told and when.
 */
export async function GET(request: Request) {
  // Fail closed: without a configured secret this route would let anyone trigger notifications.
  const secret = process.env.CRON_SECRET;
  if (!secret)
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 503 },
    );
  if (request.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await runBankGuaranteeDaily()) });
  } catch (error) {
    console.error("[bank-guarantee-reminders]", error);
    return NextResponse.json(
      { error: "The Bank Guarantee daily check failed." },
      { status: 500 },
    );
  }
}
