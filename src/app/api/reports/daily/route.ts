import { NextRequest, NextResponse } from 'next/server';
import jwt from 'jsonwebtoken';
import pool from '@/lib/db';

function verifyToken(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return null;
  }

  try {
    return jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key') as { id: number; username: string; role: string };
  } catch (error) {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const user = verifyToken(request);

  if (!user) {
    return NextResponse.json({ message: 'Token requis' }, { status: 401 });
  }

  // Only supervisors and managers can access daily reports
  if (user.role !== 'superviseur' && user.role !== 'manager') {
    return NextResponse.json({ message: 'Accès non autorisé' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const startDateParam = searchParams.get('start_date');
    const endDateParam = searchParams.get('end_date');

    // Default to today if no dates provided
    const today = new Date().toISOString().split('T')[0];
    const startDate = startDateParam || today;
    const endDate = endDateParam || today;

    // Get invoices count by status for date range
    const invoicesQuery = `
      SELECT
        COUNT(*) as total_invoices,
        COUNT(*) FILTER (WHERE status = 'paid') as paid_invoices,
        COUNT(*) FILTER (WHERE status = 'sent') as sent_invoices,
        COUNT(*) FILTER (WHERE status = 'draft') as draft_invoices,
        COUNT(*) FILTER (WHERE status = 'validated') as validated_invoices,
        COUNT(*) FILTER (WHERE status = 'rejected') as rejected_invoices
      FROM invoices
      WHERE DATE(created_at) >= $1 AND DATE(created_at) <= $2
    `;
    const invoicesResult = await pool.query(invoicesQuery, [startDate, endDate]);

    // Get revenue by currency for date range - use items currency
    const revenueByCurrencyQuery = `
      WITH invoice_currencies AS (
        SELECT
          id,
          final_amount,
          status,
          COALESCE(
            CASE
              WHEN (items->0->>'currency') IS NOT NULL THEN (items->0->>'currency')
              ELSE currency
            END,
            'CDF'
          ) as item_currency
        FROM invoices
        WHERE DATE(created_at) >= $1 AND DATE(created_at) <= $2
      )
      SELECT
        item_currency as currency,
        COALESCE(SUM(final_amount), 0) as total_revenue,
        COALESCE(SUM(final_amount) FILTER (WHERE status = 'paid'), 0) as paid_revenue
      FROM invoice_currencies
      GROUP BY item_currency
    `;
    const revenueByCurrencyResult = await pool.query(revenueByCurrencyQuery, [startDate, endDate]);

    const formatCurrencyStats = (results: any[]) => {
      const stats = { CDF: { total_revenue: 0, paid_revenue: 0 }, USD: { total_revenue: 0, paid_revenue: 0 } };
      results.forEach(row => {
        const currencyStr = (row.currency || '').toString().toUpperCase().trim();
        const currency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
        stats[currency].total_revenue = parseFloat(row.total_revenue) || 0;
        stats[currency].paid_revenue = parseFloat(row.paid_revenue) || 0;
      });
      return stats;
    };

    // Get payments count for date range
    const paymentsQuery = `
      SELECT
        COUNT(*) as total_payments
      FROM payments
      WHERE DATE(payment_date) >= $1 AND DATE(payment_date) <= $2
    `;
    const paymentsResult = await pool.query(paymentsQuery, [startDate, endDate]);

    // Get payments by currency for date range
    const paymentsByCurrencyQuery = `
      SELECT
        p.currency,
        COALESCE(SUM(p.amount), 0) as total_amount
      FROM payments p
      WHERE DATE(p.payment_date) >= $1 AND DATE(p.payment_date) <= $2
      GROUP BY p.currency
    `;
    const paymentsByCurrencyResult = await pool.query(paymentsByCurrencyQuery, [startDate, endDate]);

    const formatPaymentsByCurrency = (results: any[]) => {
      const stats = { CDF: 0, USD: 0 };
      results.forEach(row => {
        const currencyStr = (row.currency || '').toString().toUpperCase().trim();
        const currency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
        stats[currency] = parseFloat(row.total_amount) || 0;
      });
      return stats;
    };

    // Get detailed invoice list for date range
    const invoiceListQuery = `
      SELECT
        id,
        invoice_number,
        client_name,
        total_amount,
        final_amount,
        currency,
        status,
        created_at,
        infographer_id,
        items
      FROM invoices
      WHERE DATE(created_at) >= $1 AND DATE(created_at) <= $2
      ORDER BY created_at DESC
    `;
    const invoiceListResult = await pool.query(invoiceListQuery, [startDate, endDate]);

    // Get detailed payment list for date range
    const paymentListQuery = `
      SELECT
        p.id,
        p.amount,
        p.currency,
        p.payment_date,
        p.payment_method,
        i.invoice_number,
        i.client_name
      FROM payments p
      JOIN invoices i ON p.invoice_id = i.id
      WHERE DATE(p.payment_date) >= $1 AND DATE(p.payment_date) <= $2
      ORDER BY p.payment_date DESC
    `;
    const paymentListResult = await pool.query(paymentListQuery, [startDate, endDate]);

    // Normalize currency in invoice list - use currency from items if available
    const normalizedInvoices = invoiceListResult.rows.map((invoice: any) => {
      let invoiceCurrency = invoice.currency || 'CDF';

      // Try to get currency from items if invoice currency is CDF
      if (invoiceCurrency === 'CDF' && invoice.items) {
        try {
          const items = typeof invoice.items === 'string' ? JSON.parse(invoice.items) : invoice.items;
          if (Array.isArray(items) && items.length > 0 && items[0].currency) {
            const itemCurrency = items[0].currency.toString().toUpperCase().trim();
            if (itemCurrency === 'USD' || itemCurrency === '$' || itemCurrency === 'DOLLAR') {
              invoiceCurrency = 'USD';
            }
          }
        } catch (e) {
          console.error('Error parsing items:', e);
        }
      }

      return { ...invoice, currency: invoiceCurrency };
    });

    // Normalize currency in payment list
    const normalizedPayments = paymentListResult.rows.map((payment: any) => {
      const currencyStr = (payment.currency || '').toString().toUpperCase().trim();
      const normalizedCurrency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
      return { ...payment, currency: normalizedCurrency };
    });

    const report = {
      start_date: startDate,
      end_date: endDate,
      invoices: {
        ...invoicesResult.rows[0],
        by_currency: formatCurrencyStats(revenueByCurrencyResult.rows),
        list: normalizedInvoices
      },
      payments: {
        ...paymentsResult.rows[0],
        by_currency: formatPaymentsByCurrency(paymentsByCurrencyResult.rows),
        list: normalizedPayments
      }
    };

    return NextResponse.json(report);
  } catch (error) {
    console.error('Get daily report error:', error);
    return NextResponse.json({ message: 'Erreur serveur' }, { status: 500 });
  }
}
