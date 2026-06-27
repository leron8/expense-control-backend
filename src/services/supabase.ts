import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type {
  TransactionType,
  TransactionRowDB,
  TransactionRow,
  ParsedTransaction,
  DashboardSummary,
  ExpenseByCategory
} from "@shared/finance-types";

const INCOME_TYPES: TransactionType[] = ["income", "adjustment", "refund"];
const EXPENSE_TYPES: TransactionType[] = ["expense", "payroll"];

// Supabase clients return numeric fields as strings.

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

function buildTransactionPayload({
  companyId,
  payload
}: {
  companyId: string;
  payload: Record<string, unknown>;
}) {
  return {
    ...payload,
    company_id: companyId
  };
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
  const payload = buildTransactionPayload({
    companyId,
    payload: {
      transaction_type: parsed.type,
      account_id: parsed.account_id ?? null,
      project_id: parsed.project_id ?? null,
      supplier_id: parsed.supplier_id ?? null,
      client_id: parsed.client_id ?? null,
      employee_id: parsed.employee_id ?? null,
      vehicle_id: parsed.vehicle_id ?? null,
      expense_category_id: parsed.expense_category_id ?? null,
      cost_center_id: parsed.cost_center_id ?? null,
      amount: parsed.amount,
      currency: parsed.currency,
      transaction_date: parsed.transaction_date ?? new Date().toISOString().slice(0, 10),
      payment_method: parsed.payment_method ?? null,
      description: parsed.description ?? null,
      client: parsed.client ?? null,
      category: parsed.category ?? null,
      notes: parsed.notes ?? null,
      receipt_url: parsed.receipt_url ?? null
    }
  });

  const { data, error } = await db
    .from("transactions")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;
  return normalizeTransactionRow(data as TransactionRowDB);
}

export async function createTransaction({
  db,
  companyId,
  payload
}: {
  db: SupabaseClient;
  companyId: string;
  payload: Record<string, unknown>;
}): Promise<TransactionRow> {
  const row = buildTransactionPayload({ companyId, payload });
  const { data, error } = await db.from("transactions").insert(row).select("*").single();

  if (error) throw error;
  return normalizeTransactionRow(data as TransactionRowDB);
}

export async function updateTransaction({
  db,
  companyId,
  transactionId,
  payload
}: {
  db: SupabaseClient;
  companyId: string;
  transactionId: string;
  payload: Record<string, unknown>;
}): Promise<TransactionRow> {
  const { data, error } = await db
    .from("transactions")
    .update(payload)
    .eq("id", transactionId)
    .eq("company_id", companyId)
    .select("*")
    .single();

  if (error) throw error;
  return normalizeTransactionRow(data as TransactionRowDB);
}

export async function deleteTransaction({
  db,
  companyId,
  transactionId
}: {
  db: SupabaseClient;
  companyId: string;
  transactionId: string;
}): Promise<void> {
  const { error } = await db.from("transactions").delete().eq("id", transactionId).eq("company_id", companyId);

  if (error) throw error;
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
    .gte("transaction_date", startInclusive)
    .lt("transaction_date", endExclusive);

  if (error) throw error;

  const rows = (data ?? []) as Array<{ transaction_type: TransactionType; amount: string }>;
  let incomeTotal = 0;
  let expenseTotal = 0;
  for (const r of rows) {
    const amt = Number(r.amount);
    if (INCOME_TYPES.includes(r.transaction_type)) incomeTotal += amt;
    else if (EXPENSE_TYPES.includes(r.transaction_type)) expenseTotal += amt;
  }

  return {
    incomeTotal,
    expenseTotal,
    balance: incomeTotal - expenseTotal
  };
}


export async function getDashboardSummary({
  db,
  companyId,
  limit
}: {
  db: SupabaseClient;
  companyId: string;
  limit: number;
}): Promise<DashboardSummary> {
  const [transactionsResult, recentResult, expenseByCategoryResult, payrollResult, projectsResult, vehiclesResult] = await Promise.all([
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
      .limit(limit),
    db
      .from("transactions")
      .select("expense_category_id, amount")
      .eq("company_id", companyId)
      .eq("transaction_type", "expense"),
    db
      .from("employees")
      .select("salary")
      .eq("company_id", companyId),
    db
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId),
    db
      .from("vehicles")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
  ]);

  if (transactionsResult.error) throw transactionsResult.error;
  if (recentResult.error) throw recentResult.error;
  if (expenseByCategoryResult.error) throw expenseByCategoryResult.error;
  if (payrollResult.error) throw payrollResult.error;
  if (projectsResult.error) throw projectsResult.error;
  if (vehiclesResult.error) throw vehiclesResult.error;

  let incomeTotal = 0;
  let expenseTotal = 0;
  const rows = (transactionsResult.data ?? []) as Array<{ transaction_type: TransactionType; amount: string }>;
  for (const row of rows) {
    const amt = Number(row.amount);
    if (INCOME_TYPES.includes(row.transaction_type)) incomeTotal += amt;
    else if (EXPENSE_TYPES.includes(row.transaction_type)) expenseTotal += amt;
  }

  const categoryMap = new Map<string, number>();
  const expenseRows = (expenseByCategoryResult.data ?? []) as Array<{
    expense_category_id: string | null;
    amount: string;
  }>;

  const categoryIds = Array.from(
    new Set(expenseRows.map((row) => row.expense_category_id).filter((id): id is string => Boolean(id)))
  );

  let categoryNameMap = new Map<string, string>();
  if (categoryIds.length > 0) {
    const categoriesResult = await db
      .from("expense_categories")
      .select("id, name")
      .in("id", categoryIds);

    if (!categoriesResult.error) {
      categoryNameMap = new Map(
        (categoriesResult.data ?? []).map((row: { id: string; name: string }) => [row.id, row.name])
      );
    }
  }

  for (const row of expenseRows) {
    const category = row.expense_category_id
      ? categoryNameMap.get(row.expense_category_id) ?? "Uncategorized"
      : "Uncategorized";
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
    .slice(0, 10);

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
    pendingInvoices: 0,
    activeVehicles
  };
}
