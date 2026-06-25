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

export type ExpenseByCategory = {
  category: string;
  amount: number;
  percentage: number;
};

export type DashboardSummary = {
  incomeTotal: number;
  expenseTotal: number;
  balance: number;
  recentTransactions: TransactionRow[];
  expensesByCategory: ExpenseByCategory[];
  payrollThisMonth: number;
  activeProjects: number;
  pendingInvoices: number;
  activeVehicles: number;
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
  // Single efficient query using Promise.all to avoid n+1
  const [transactionsResult, recentResult, expenseByCategoryResult, payrollResult, projectsResult, vehiclesResult] = await Promise.all([
    // All transactions for income/expense totals
    db
      .from("transactions")
      .select("transaction_type, amount")
      .eq("company_id", companyId)
      .limit(1000),
    // Recent transactions
    db
      .from("transactions")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(limit),
    // Expenses by category
    db
      .from("transactions")
      .select("category_id, amount, expense_categories(name)")
      .eq("company_id", companyId)
      .eq("transaction_type", "expense"),
    // Payroll (active employees salaries)
    db
      .from("employees")
      .select("salary")
      .eq("company_id", companyId)
      .eq("status", "active"),
    // Active projects count
    db
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .eq("status", "active"),
    // Active vehicles
    db
      .from("vehicles")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .in("status", ["available", "in_use"])
  ]);

  if (transactionsResult.error) throw transactionsResult.error;
  if (recentResult.error) throw recentResult.error;
  if (expenseByCategoryResult.error) throw expenseByCategoryResult.error;
  if (payrollResult.error) throw payrollResult.error;

  // Calculate income/expense totals
  let incomeTotal = 0;
  let expenseTotal = 0;
  const rows = (transactionsResult.data ?? []) as Array<{ transaction_type: "income" | "expense"; amount: string }>;
  for (const row of rows) {
    const amt = Number(row.amount);
    if (row.transaction_type === "income") incomeTotal += amt;
    else expenseTotal += amt;
  }

  // Calculate expenses by category
  const categoryMap = new Map<string, number>();
  const expenseRows = (expenseByCategoryResult.data ?? []) as Array<{
    category_id: string | null;
    amount: string;
    expense_categories: { name: string } | null;
  }>;
  for (const row of expenseRows) {
    const category = row.expense_categories?.name || "Uncategorized";
    const amt = Number(row.amount);
    categoryMap.set(category, (categoryMap.get(category) ?? 0) + amt);
  }

  const expensesByCategory: ExpenseByCategory[] = Array.from(categoryMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: expenseTotal > 0 ? (amount / expenseTotal) * 100 : 0
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10); // Top 10 categories

  // Calculate payroll
  const payrollRows = (payrollResult.data ?? []) as Array<{ salary: string | null }>;
  const payrollThisMonth = payrollRows.reduce((sum, row) => sum + Number(row.salary ?? 0), 0);

  const recentTransactions = (recentResult.data ?? []) as TransactionRowDB[];
  const activeProjects = projectsResult.count ?? 0;
  const activeVehicles = vehiclesResult.count ?? 0;

  return {
    incomeTotal,
    expenseTotal,
    balance: incomeTotal - expenseTotal,
    recentTransactions: recentTransactions.map(normalizeTransactionRow),
    expensesByCategory,
    payrollThisMonth,
    activeProjects,
    pendingInvoices: 0, // TODO: Calculate from invoices table or transactions
    activeVehicles
  };
}

