import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { requireOrg } from "../middleware/auth";

export function createDashboardRouter(db: SupabaseClient) {
  const router = Router();

  router.get("/", requireOrg(db), async (req: Request, res: Response) => {
    try {
      const orgId = req.organizationId!;

      // 1) Totals de ingresos y gastos (transacciones posted, no eliminadas)
      const { data: totals, error: totalsErr } = await db
        .from("transactions")
        .select("direction, amount")
        .eq("organization_id", orgId)
        .eq("status", "posted")
        .is("deleted_at", null);

      if (totalsErr) throw totalsErr;

      let incomeTotal = 0;
      let expenseTotal = 0;
      for (const row of (totals ?? []) as Array<{ direction: string; amount: string | number }>) {
        const amt = Number(row.amount);
        if (row.direction === "in") incomeTotal += amt;
        else expenseTotal += amt;
      }

      // 2) Transacciones recientes (con joins para nombres)
      const { data: recent, error: recentErr } = await db
        .from("transactions")
        .select(`
          *,
          accounts!account_id(name),
          clients!client_id(name),
          suppliers!supplier_id(name),
          categories!category_id(name)
        `)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(8);

      if (recentErr) throw recentErr;

      const recentTransactions = (recent ?? []).map((row: any) => ({
        id: row.id,
        organization_id: row.organization_id,
        account_id: row.account_id,
        account_name: row.accounts?.name ?? null,
        client_id: row.client_id,
        client_name: row.clients?.name ?? null,
        supplier_id: row.supplier_id,
        supplier_name: row.suppliers?.name ?? null,
        category_id: row.category_id,
        category_name: row.categories?.name ?? null,
        transaction_date: row.transaction_date,
        direction: row.direction,
        kind: row.kind,
        amount: Number(row.amount),
        currency: row.currency,
        payment_method: row.payment_method,
        status: row.status,
        description: row.description,
        notes: row.notes,
        created_at: row.created_at,
      }));

      // 3) Gastos por categoría
      const { data: expenseRows, error: expErr } = await db
        .from("transactions")
        .select("category_id, amount, categories!category_id(name)")
        .eq("organization_id", orgId)
        .eq("direction", "out")
        .eq("status", "posted")
        .is("deleted_at", null);

      if (expErr) throw expErr;

      const catMap = new Map<string, number>();
      for (const row of (expenseRows ?? []) as Array<{ category_id: string | null; amount: string | number; categories?: { name: string } | null }>) {
        const catName = row.categories?.name ?? "Sin categoría";
        const amt = Number(row.amount);
        catMap.set(catName, (catMap.get(catName) ?? 0) + amt);
      }

      const expensesByCategory = Array.from(catMap.entries())
        .map(([category, amount]) => ({
          category,
          amount,
          percentage: expenseTotal > 0 ? (amount / expenseTotal) * 100 : 0,
        }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 10);

      // 4) Saldos de cuentas
      const { data: accounts, error: accErr } = await db
        .from("accounts")
        .select("id, name, opening_balance, currency")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .is("deleted_at", null);

      if (accErr) throw accErr;

      // Calcular delta de movimientos por cuenta
      const accountIds = (accounts ?? []).map((a: any) => a.id);
      const accountBalances = (accounts ?? []).map((acc: any) => ({
        account_id: acc.id,
        account_name: acc.name,
        current_balance: Number(acc.opening_balance),
        currency: acc.currency,
      }));

      if (accountIds.length > 0) {
        const { data: movements } = await db
          .from("transactions")
          .select("account_id, direction, amount")
          .eq("organization_id", orgId)
          .eq("status", "posted")
          .is("deleted_at", null)
          .in("account_id", accountIds);

        for (const tx of (movements ?? []) as Array<{ account_id: string; direction: string; amount: string | number }>) {
          const balance = accountBalances.find((b: any) => b.account_id === tx.account_id);
          if (balance) {
            const amt = Number(tx.amount);
            balance.current_balance += tx.direction === "in" ? amt : -amt;
          }
        }
      }

      return res.json({
        incomeTotal,
        expenseTotal,
        balance: incomeTotal - expenseTotal,
        recentTransactions,
        expensesByCategory,
        accountBalances,
      });
    } catch (error) {
      console.error("Dashboard error:", error);
      const message = error instanceof Error ? error.message : "Error fetching dashboard";
      return res.status(500).json({ error: message });
    }
  });

  return router;
}