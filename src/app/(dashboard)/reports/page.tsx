'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import * as XLSX from 'xlsx';

interface DailyReport {
  start_date: string;
  end_date: string;
  invoices: {
    total_invoices: number;
    paid_invoices: number;
    sent_invoices: number;
    draft_invoices: number;
    validated_invoices: number;
    rejected_invoices: number;
    by_currency: {
      CDF: { total_revenue: number; paid_revenue: number };
      USD: { total_revenue: number; paid_revenue: number };
    };
    list: any[];
  };
  payments: {
    total_payments: number;
    by_currency: { CDF: number; USD: number };
    list: any[];
  };
}

const ReportsPage = () => {
  const { user, token } = useAuth();
  const [loading, setLoading] = useState(true);
  const [reportLoading, setReportLoading] = useState(false);
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apiCall = async (url: string, options?: RequestInit) => {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        ...options?.headers,
      },
    });
    if (!response.ok) {
      throw new Error('API call failed');
    }
    return response.json();
  };

  useEffect(() => {
    setLoading(false);
  }, [token]);

  const getWelcomeMessage = () => {
    if (!user) return '';
    const roleMessages: Record<string, string> = {
      'manager': 'Manager',
      'superviseur': 'Superviseur',
      'infographe': 'Infographe',
      'caissière': 'Caissière'
    };
    const roleDisplay = roleMessages[user.role] || user.role;
    return `Bienvenue ${roleDisplay}`;
  };

  const canGenerateReport = user?.role === 'superviseur' || user?.role === 'manager';

  const generateReport = async () => {
    if (!canGenerateReport) return;

    setReportLoading(true);
    setError(null);
    try {
      const data = await apiCall(`/api/reports/daily?start_date=${startDate}&end_date=${endDate}`);
      setReport(data);
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la génération du rapport');
    } finally {
      setReportLoading(false);
    }
  };

  const formatCurrency = (amount: number, currency: string) => {
    return new Intl.NumberFormat('fr-CD', {
      style: 'currency',
      currency: currency === 'USD' ? 'USD' : 'CDF',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
  };

  const exportToExcel = () => {
    if (!report) return;

    // Create workbook
    const wb = XLSX.utils.book_new();

    // Summary sheet
    const summaryData = [
      ['RAPPORT', `Du ${report.start_date} au ${report.end_date}`],
      [''],
      ['STATISTIQUES DES FACTURES'],
      ['Total factures', report.invoices.total_invoices],
      ['Factures payées', report.invoices.paid_invoices],
      ['Factures envoyées', report.invoices.sent_invoices],
      ['Factures validées', report.invoices.validated_invoices],
      ['Brouillons', report.invoices.draft_invoices],
      ['Factures rejetées', report.invoices.rejected_invoices],
      [''],
      ['REVENUS PAR DEVISE'],
      ['Devise', 'Total', 'Payé'],
      ['CDF', report.invoices.by_currency.CDF.total_revenue, report.invoices.by_currency.CDF.paid_revenue],
      ['USD', report.invoices.by_currency.USD.total_revenue, report.invoices.by_currency.USD.paid_revenue],
      [''],
      ['STATISTIQUES DES PAIEMENTS'],
      ['Total paiements', report.payments.total_payments],
      ['Montant CDF', report.payments.by_currency.CDF],
      ['Montant USD', report.payments.by_currency.USD],
    ];
    const summaryWs = XLSX.utils.aoa_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, summaryWs, 'Résumé');

    // Invoices sheet
    const invoicesData = [
      ['N° Facture', 'Client', 'Montant', 'Devise', 'Statut', 'Date'],
      ...report.invoices.list.map((invoice: any) => [
        invoice.invoice_number,
        invoice.client_name,
        invoice.final_amount,
        invoice.currency,
        invoice.status,
        new Date(invoice.created_at).toLocaleDateString('fr-FR')
      ])
    ];
    const invoicesWs = XLSX.utils.aoa_to_sheet(invoicesData);

    // Add total row for invoices by currency
    const cdfInvoicesTotal = report.invoices.list
      .filter((inv: any) => inv.currency === 'CDF')
      .reduce((sum: number, inv: any) => sum + inv.final_amount, 0);
    const usdInvoicesTotal = report.invoices.list
      .filter((inv: any) => inv.currency === 'USD')
      .reduce((sum: number, inv: any) => sum + inv.final_amount, 0);

    XLSX.utils.sheet_add_aoa(invoicesWs, [
      ['', '', '', '', '', ''],
      ['', '', 'Total CDF:', cdfInvoicesTotal, 'CDF', ''],
      ['', '', 'Total USD:', usdInvoicesTotal, 'USD', ''],
    ], { origin: -1 });

    XLSX.utils.book_append_sheet(wb, invoicesWs, 'Factures');

    // Payments sheet
    const paymentsData = [
      ['N° Facture', 'Client', 'Montant', 'Devise', 'Méthode', 'Date'],
      ...report.payments.list.map((payment: any) => [
        payment.invoice_number,
        payment.client_name,
        payment.amount,
        payment.currency,
        payment.payment_method,
        new Date(payment.payment_date).toLocaleDateString('fr-FR')
      ])
    ];
    const paymentsWs = XLSX.utils.aoa_to_sheet(paymentsData);

    // Add total row for payments by currency
    const cdfPaymentsTotal = report.payments.list
      .filter((pay: any) => pay.currency === 'CDF')
      .reduce((sum: number, pay: any) => sum + pay.amount, 0);
    const usdPaymentsTotal = report.payments.list
      .filter((pay: any) => pay.currency === 'USD')
      .reduce((sum: number, pay: any) => sum + pay.amount, 0);

    XLSX.utils.sheet_add_aoa(paymentsWs, [
      ['', '', '', '', '', ''],
      ['', '', 'Total CDF:', cdfPaymentsTotal, 'CDF', ''],
      ['', '', 'Total USD:', usdPaymentsTotal, 'USD', ''],
    ], { origin: -1 });

    XLSX.utils.book_append_sheet(wb, paymentsWs, 'Paiements');

    // Generate and download file
    const fileName = `rapport_${report.start_date}_${report.end_date}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  if (loading) return <div className="min-h-screen bg-gray-100 p-6">Chargement...</div>;

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="max-w-7xl mx-auto">
        <header className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Rapports</h1>
          <p className="mt-2 text-gray-600">{getWelcomeMessage()} - Rapports et statistiques</p>
        </header>

        {canGenerateReport ? (
          <div className="space-y-6">
            {/* Report Generator */}
            <div className="bg-white rounded-xl shadow-md p-6">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">Générer un rapport</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Date début
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Date fin
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    onClick={generateReport}
                    disabled={reportLoading}
                    className="w-full px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
                  >
                    {reportLoading ? 'Génération...' : 'Générer le rapport'}
                  </button>
                </div>
              </div>
              {error && (
                <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700">
                  {error}
                </div>
              )}
            </div>

            {/* Report Display */}
            {report && (
              <div className="space-y-6">
                <div className="flex justify-end">
                  <button
                    onClick={exportToExcel}
                    className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    Exporter en Excel
                  </button>
                </div>

                {/* Invoice Summary */}
                <div className="bg-white rounded-xl shadow-md p-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4">
                    Résumé des factures - {report.start_date} au {report.end_date}
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
                    <div className="bg-blue-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Total</p>
                      <p className="text-2xl font-bold text-blue-600">{report.invoices.total_invoices}</p>
                    </div>
                    <div className="bg-green-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Payées</p>
                      <p className="text-2xl font-bold text-green-600">{report.invoices.paid_invoices}</p>
                    </div>
                    <div className="bg-yellow-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Envoyées</p>
                      <p className="text-2xl font-bold text-yellow-600">{report.invoices.sent_invoices}</p>
                    </div>
                    <div className="bg-purple-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Validées</p>
                      <p className="text-2xl font-bold text-purple-600">{report.invoices.validated_invoices}</p>
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Brouillons</p>
                      <p className="text-2xl font-bold text-gray-600">{report.invoices.draft_invoices}</p>
                    </div>
                    <div className="bg-red-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Rejetées</p>
                      <p className="text-2xl font-bold text-red-600">{report.invoices.rejected_invoices}</p>
                    </div>
                  </div>

                  {/* Revenue by Currency */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                    <div className="border border-gray-200 rounded-lg p-4">
                      <h4 className="font-medium text-gray-900 mb-2">Revenu CDF</h4>
                      <p className="text-lg font-semibold text-gray-700">
                        Total: {formatCurrency(report.invoices.by_currency.CDF.total_revenue, 'CDF')}
                      </p>
                      <p className="text-sm text-green-600">
                        Payé: {formatCurrency(report.invoices.by_currency.CDF.paid_revenue, 'CDF')}
                      </p>
                    </div>
                    <div className="border border-gray-200 rounded-lg p-4">
                      <h4 className="font-medium text-gray-900 mb-2">Revenu USD</h4>
                      <p className="text-lg font-semibold text-gray-700">
                        Total: {formatCurrency(report.invoices.by_currency.USD.total_revenue, 'USD')}
                      </p>
                      <p className="text-sm text-green-600">
                        Payé: {formatCurrency(report.invoices.by_currency.USD.paid_revenue, 'USD')}
                      </p>
                    </div>
                  </div>

                  {/* Invoice List */}
                  <div>
                    <h4 className="font-medium text-gray-900 mb-3">Liste des factures</h4>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">N° Facture</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Client</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Montant</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Devise</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Statut</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {report.invoices.list.map((invoice: any) => (
                            <tr key={invoice.id}>
                              <td className="px-4 py-3 text-sm text-gray-900">{invoice.invoice_number}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{invoice.client_name}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{formatCurrency(invoice.final_amount, invoice.currency)}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{invoice.currency}</td>
                              <td className="px-4 py-3 text-sm">
                                <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                                  invoice.status === 'paid' ? 'bg-green-100 text-green-800' :
                                  invoice.status === 'sent' ? 'bg-yellow-100 text-yellow-800' :
                                  invoice.status === 'validated' ? 'bg-blue-100 text-blue-800' :
                                  invoice.status === 'rejected' ? 'bg-red-100 text-red-800' :
                                  'bg-gray-100 text-gray-800'
                                }`}>
                                  {invoice.status}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-sm text-gray-900">
                                {new Date(invoice.created_at).toLocaleDateString('fr-FR')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Payment Summary */}
                <div className="bg-white rounded-xl shadow-md p-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4">Résumé des paiements</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                    <div className="bg-blue-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Total paiements</p>
                      <p className="text-2xl font-bold text-blue-600">{report.payments.total_payments}</p>
                    </div>
                    <div className="bg-green-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Montant CDF</p>
                      <p className="text-2xl font-bold text-green-600">
                        {formatCurrency(report.payments.by_currency.CDF, 'CDF')}
                      </p>
                    </div>
                    <div className="bg-purple-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600">Montant USD</p>
                      <p className="text-2xl font-bold text-purple-600">
                        {formatCurrency(report.payments.by_currency.USD, 'USD')}
                      </p>
                    </div>
                  </div>

                  {/* Payment List */}
                  <div>
                    <h4 className="font-medium text-gray-900 mb-3">Liste des paiements</h4>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">N° Facture</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Client</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Montant</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Devise</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Méthode</th>
                            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {report.payments.list.map((payment: any) => (
                            <tr key={payment.id}>
                              <td className="px-4 py-3 text-sm text-gray-900">{payment.invoice_number}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{payment.client_name}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{formatCurrency(payment.amount, payment.currency)}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{payment.currency}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">{payment.payment_method}</td>
                              <td className="px-4 py-3 text-sm text-gray-900">
                                {new Date(payment.payment_date).toLocaleDateString('fr-FR')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-md p-6">
            <p className="text-gray-600">
              Vous n'avez pas les permissions nécessaires pour générer des rapports. Cette fonctionnalité est réservée aux superviseurs et managers.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportsPage;
