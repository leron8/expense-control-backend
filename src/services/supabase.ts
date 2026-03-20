import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { ParsedTransaction } from "./openai";

export type TransactionRow = {
  id: string;
  company_id: string;
  type: "income" | "expense";
  amount: string; // numeric comes back as string
  currency: string;
  description: string | null;
  client: string | null;
  category: string | null;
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
    type: parsed.type,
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
  return data as TransactionRow;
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
  return (data ?? []) as TransactionRow[];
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
    .select("type, amount")
    .eq("company_id", companyId)
    .gte("created_at", startInclusive)
    .lt("created_at", endExclusive);

  if (error) throw error;

  const rows = (data ?? []) as Array<{ type: "income" | "expense"; amount: string }>;
  let incomeTotal = 0;
  let expenseTotal = 0;
  for (const r of rows) {
    const amt = Number(r.amount);
    if (r.type === "income") incomeTotal += amt;
    else expenseTotal += amt;
  }

  return {
    incomeTotal,
    expenseTotal,
    balance: incomeTotal - expenseTotal
  };
}

