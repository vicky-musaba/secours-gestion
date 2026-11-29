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
    const dateParam = searchParams.get('date');
    const reportDate = dateParam ? new Date(dateParam) : new Date();

    // Format date for SQL query
    const dateStr = reportDate.toISOString().split('T')[0];

    // Get today's invoices count by status
    const invoicesQuery = `
      SELECT
        COUNT(*) as total_invoices,
        COUNT(*) FILTER (WHERE status = 'paid') as paid_invoices,
        COUNT(*) FILTER (WHERE status = 'sent') as sent_invoices,
        COUNT(*) FILTER (WHERE status = 'draft') as draft_invoices,
        COUNT(*) FILTER (WHERE status = 'validated') as validated_invoices,
        COUNT(*) FILTER (WHERE status = 'rejected') as rejected_invoices
      FROM invoices
      WHERE DATE(created_at) = $1
    `;
    const invoicesResult = await pool.query(invoicesQuery, [dateStr]);

    // Get revenue by currency
    const revenueByCurrencyQuery = `
      SELECT
        currency,
        COALESCE(SUM(final_amount), 0) as total_revenue,
        COALESCE(SUM(final_amount) FILTER (WHERE status = 'paid'), 0) as paid_revenue
      FROM invoices
      WHERE DATE(created_at) = $1
      GROUP BY currency
    `;
    const revenueByCurrencyResult = await pool.query(revenueByCurrencyQuery, [dateStr]);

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

    // Get today's payments count
    const paymentsQuery = `
      SELECT
        COUNT(*) as total_payments
      FROM payments
      WHERE DATE(payment_date) = $1
    `;
    const paymentsResult = await pool.query(paymentsQuery, [dateStr]);

    // Get payments by currency
    const paymentsByCurrencyQuery = `
      SELECT
        p.currency,
        COALESCE(SUM(p.amount), 0) as total_amount
      FROM payments p
      WHERE DATE(p.payment_date) = $1
      GROUP BY p.currency
    `;
    const paymentsByCurrencyResult = await pool.query(paymentsByCurrencyQuery, [dateStr]);

    const formatPaymentsByCurrency = (results: any[]) => {
      const stats = { CDF: 0, USD: 0 };
      results.forEach(row => {
        const currencyStr = (row.currency || '').toString().toUpperCase().trim();
        const currency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
        stats[currency] = parseFloat(row.total_amount) || 0;
      });
      return stats;
    };

    // Get detailed invoice list for the day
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
        infographer_id
      FROM invoices
      WHERE DATE(created_at) = $1
      ORDER BY created_at DESC
    `;
    const invoiceListResult = await pool.query(invoiceListQuery, [dateStr]);

    // Get detailed payment list for the day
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
      WHERE DATE(p.payment_date) = $1
      ORDER BY p.payment_date DESC
    `;
    const paymentListResult = await pool.query(paymentListQuery, [dateStr]);

    // Normalize currency in invoice list
    const normalizedInvoices = invoiceListResult.rows.map((invoice: any) => {
      const currencyStr = (invoice.currency || '').toString().toUpperCase().trim();
      const normalizedCurrency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
      return { ...invoice, currency: normalizedCurrency };
    });

    // Normalize currency in payment list
    const normalizedPayments = paymentListResult.rows.map((payment: any) => {
      const currencyStr = (payment.currency || '').toString().toUpperCase().trim();
      const normalizedCurrency = currencyStr === 'USD' || currencyStr === '$' || currencyStr === 'DOLLAR' ? 'USD' : 'CDF';
      return { ...payment, currency: normalizedCurrency };
    });

    const report = {
      date: dateStr,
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
