import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { ParsedTransaction } from "./openai";

export type TransactionRowDB = {
  id: string;
  company_id: string;
  transaction_type: "income" | "expense";
  amount: string; // numeric comes back as string
  currency: string;
  description: string | null;
  client: string | null;
  category: string | null;
  created_at: string;
};

export type TransactionRow = Omit<TransactionRowDB, "transaction_type"> & {
  type: "income" | "expense";
};

function normalizeTransactionRow(row: TransactionRowDB): TransactionRow {
  const { transaction_type, ...rest } = row;
  return {
    ...rest,
    type: transaction_type
  };
}

export type TransactionConfirmationRow = {
  id: string;
  company_id: string;
  from_whatsapp: string;
  parsed: unknown;
  transcript: string | null;
  status: "pending" | "confirmed" | "rejected";
  created_at: string;
};

export function createSupabaseClient({
  url,
  serviceRoleKey
}: {
  url: string;
  serviceRoleKey: string;
}): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false }
  });
}

export async function insertTransactionConfirmation({
  db,
  companyId,
  fromWhatsapp,
  parsed,
  transcript
}: {
  db: SupabaseClient;
  companyId: string;
  fromWhatsapp: string;
  parsed: ParsedTransaction;
  transcript: string;
}): Promise<TransactionConfirmationRow> {
  const payload = {
    company_id: companyId,
    from_whatsapp: fromWhatsapp,
    parsed,
    transcript
  };

  const { data, error } = await db
    .from("transaction_confirmations")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;
  return data as TransactionConfirmationRow;
}

export async function getLatestPendingConfirmation({
  db,
  companyId,
  fromWhatsapp
}: {
  db: SupabaseClient;
  companyId: string;
  fromWhatsapp: string;
}): Promise<TransactionConfirmationRow | null> {
  const { data, error } = await db
    .from("transaction_confirmations")
    .select("*")
    .eq("company_id", companyId)
    .eq("from_whatsapp", fromWhatsapp)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) throw error;
  const row = (data ?? [])[0] as TransactionConfirmationRow | undefined;
  return row ?? null;
}

export async function updateConfirmationStatus({
  db,
  confirmationId,
  status
}: {
  db: SupabaseClient;
  confirmationId: string;
  status: "confirmed" | "rejected";
}): Promise<void> {
  const { error } = await db
    .from("transaction_confirmations")
    .update({ status })
    .eq("id", confirmationId);

  if (error) throw error;
}

export async function insertTransaction({
  db,
  companyId,
  parsed
}: {
  db: SupabaseClient;
  companyId: string;
  parsed: ParsedTransaction;
}): Promise<TransactionRow> {
  const payload = {
    company_id: companyId,
    transaction_type: parsed.type,
    amount: parsed.amount,
    currency: parsed.currency,
    description: parsed.description,
    client: parsed.client,
    category: parsed.category
  };

  const { data, error } = await db
    .from("transactions")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;
  return normalizeTransactionRow(data as TransactionRowDB);
}

export async function listTransactions({
  db,
  companyId,
  limit
}: {
  db: SupabaseClient;
  companyId: string;
  limit: number;
}): Promise<TransactionRow[]> {
  const { data, error } = await db
    .from("transactions")
    .select("*")
    .eq("company_id", companyId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []).map((row: TransactionRowDB) => normalizeTransactionRow(row));
}

export async function reportMonth({
  db,
  companyId,
  startInclusive,
  endExclusive
}: {
  db: SupabaseClient;
  companyId: string;
  startInclusive: string;
  endExclusive: string;
}): Promise<{
  incomeTotal: number;
  expenseTotal: number;
  balance: number;
}> {
  const { data, error } = await db
    .from("transactions")
    .select("transaction_type, amount")
    .eq("company_id", companyId)
    .gte("created_at", startInclusive)
    .lt("created_at", endExclusive);

  if (error) throw error;

  const rows = (data ?? []) as Array<{ transaction_type: "income" | "expense"; amount: string }>;
  let incomeTotal = 0;
  let expenseTotal = 0;
  for (const r of rows) {
    const amt = Number(r.amount);
    if (r.transaction_type === "income") incomeTotal += amt;
    else expenseTotal += amt;
  }

  return {
    incomeTotal,
    expenseTotal,
    balance: incomeTotal - expenseTotal
  };
}

export type DashboardSummary = {
  incomeTotal: number;
  expenseTotal: number;
  balance: number;
  recentTransactions: TransactionRow[];
  kpis: Array<{ label: string; value: string }>;
};

export async function getDashboardSummary({
  db,
  companyId,
  limit
}: {
  db: SupabaseClient;
  companyId: string;
  limit: number;
}): Promise<DashboardSummary> {
  const [report, recentResult] = await Promise.all([
    db
      .from("transactions")
      .select("transaction_type, amount")
      .eq("company_id", companyId)
      .limit(1000),
    db
      .from("transactions")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(limit)
  ]);

  if (report.error) throw report.error;
  if (recentResult.error) throw recentResult.error;

  let incomeTotal = 0;
  let expenseTotal = 0;
  const rows = (report.data ?? []) as Array<{ transaction_type: "income" | "expense"; amount: string }>;
  for (const row of rows) {
    const amt = Number(row.amount);
    if (row.transaction_type === "income") incomeTotal += amt;
    else expenseTotal += amt;
  }

  const recentTransactions = (recentResult.data ?? []) as TransactionRowDB[];

  return {
    incomeTotal,
    expenseTotal,
    balance: incomeTotal - expenseTotal,
    recentTransactions: recentTransactions.map(normalizeTransactionRow),
    kpis: [
      { label: "Active Projects", value: "12" },
      { label: "Pending Invoices", value: "21" },
      { label: "Overdue Payments", value: "3" }
    ]
  };
}

