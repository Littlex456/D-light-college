import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Camera,
  Check,
  CreditCard,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  History,
  Image as ImageIcon,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { ActionButton, ConfirmModal, createIdempotencyKey, useAsyncLock } from '../../components/PortalUi';
import { formatClassLabel } from '../../lib/academic-helpers';
import { downloadAuthenticatedFile, readFileAsAttachment } from '../../lib/fileDownload';
import { generateFeeInvoicePdf, generatePaymentReceiptPdf, printPaymentReceipt } from '../../lib/financePdf';

type ApiFetchFn = <T>(url: string, options?: RequestInit) => Promise<T>;

const PAGE_SIZE = 12;

const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'Other'] as const;

const DOCUMENT_CATEGORIES = [
  'School calendar',
  'Examination timetable',
  'Student handbook',
  'Rules and regulations',
  'Staff documents',
  'Newsletters',
] as const;

function getAudienceHintForCategory(category: string): string {
  const lower = category.trim().toLowerCase();
  if (lower === 'student handbook') return 'Students only (Staff blocked)';
  if (lower === 'staff documents') return 'Teachers only (Students blocked)';
  return 'Students & Teachers';
}

function getAnnouncementScheduleBadge(ann: {
  isPublished?: boolean;
  startDate?: string | null;
  expiresAt?: string | null;
}): { label: string; style: string } {
  if (ann.isPublished === false) {
    return { label: 'Draft / Unpublished', style: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]' };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (ann.startDate && ann.startDate > today) {
    return { label: `Scheduled (${ann.startDate})`, style: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]' };
  }
  if (ann.expiresAt && ann.expiresAt < today) {
    return { label: `Expired (${ann.expiresAt})`, style: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' };
  }
  return { label: 'Active', style: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]' };
}

function formatNaira(amount: number): string {
  const rounded = Math.round(amount);
  return rounded < 0
    ? `-₦${Math.abs(rounded).toLocaleString('en-NG')}`
    : `₦${rounded.toLocaleString('en-NG')}`;
}

function normalizeStatusBadge(status: string) {
  if (status === 'paid') {
    return { label: 'Paid', cls: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]' };
  }
  if (status === 'partially_paid' || status === 'partial') {
    return { label: 'Partially paid', cls: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]' };
  }
  return { label: 'Unpaid', cls: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' };
}

// ============================================================================
// 1. PRINCIPAL FEES, BILLING & MANUAL PAYMENTS PANEL
// ============================================================================

export function PrincipalFeesFinancePanel({
  apiFetch,
  studentsList,
  classes,
  terms,
  onSuccess,
  onError,
  onRefreshDashboard,
}: {
  apiFetch: ApiFetchFn;
  studentsList: any[];
  classes: Array<{ id: number; name: string; arm: string; section: string }>;
  terms: Array<{ id: number; sessionId: number; name: string; isCurrent: boolean }>;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onRefreshDashboard: () => Promise<void>;
}) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [confirmDialog, setConfirmDialog] = useState<{
    lockKey: string;
    title: string;
    message: string;
    confirmLabel: string;
    loadingLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [subTab, setSubTab] = useState<
    'bills' | 'history' | 'reports' | 'generate' | 'structures' | 'categories'
  >('bills');
  const [financeData, setFinanceData] = useState<{
    summary: {
      totalBilled: number;
      totalCollected: number;
      totalOutstanding: number;
      paidCount: number;
      partialCount: number;
      unpaidCount: number;
      fullyPaidStudentsCount?: number;
      partiallyPaidStudentsCount?: number;
      unpaidStudentsCount?: number;
      totalBilledStudentsCount?: number;
      transactionCount: number;
      reversedCount?: number;
      adjustmentCount?: number;
    };
    categories: any[];
    structures: any[];
    bills: any[];
    transactions: any[];
    studentSummaries?: any[];
    reports?: {
      byClass: any[];
      byTerm: any[];
      bySession: any[];
    };
    financialAuditLogs?: any[];
  } | null>(null);
  const [loading, setLoading] = useState(true);

  // Filters & Pagination
  const [billSearch, setBillSearch] = useState('');
  const [billStatusFilter, setBillStatusFilter] = useState<
    'all' | 'unpaid' | 'partially_paid' | 'paid'
  >('all');
  const [billClassFilter, setBillClassFilter] = useState('');
  const [billTermFilter, setBillTermFilter] = useState('');
  const [billsPage, setBillsPage] = useState(1);

  const [txSearch, setTxSearch] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [receiptLookupCode, setReceiptLookupCode] = useState('');
  const [retrievedReceipt, setRetrievedReceipt] = useState<any | null>(null);

  const [studentStatusFilter, setStudentStatusFilter] = useState<
    'all' | 'paid' | 'partially_paid' | 'unpaid'
  >('all');

  // Category Form
  const [categoryForm, setCategoryForm] = useState({
    id: null as number | null,
    name: '',
    description: '',
    isCompulsoryDefault: true,
  });

  // Class Fee Structure Form
  const [structureForm, setStructureForm] = useState({
    id: null as number | null,
    categoryId: '',
    classId: '',
    termId: '',
    title: '',
    description: '',
    amount: '',
    dueDate: new Date().toISOString().slice(0, 10),
    isCompulsory: true,
  });

  // Bulk Class Billing Form
  const [bulkForm, setBulkForm] = useState({
    classId: '',
    termId: '',
    onlyCompulsory: false,
  });

  // Individual Bill Form
  const [indivForm, setIndivForm] = useState({
    studentId: '',
    termId: '',
    categoryId: '',
    title: '',
    description: '',
    amountDue: '',
    dueDate: new Date().toISOString().slice(0, 10),
    isCompulsory: true,
  });

  // Manual Payment Modal State (supports Student -> Outstanding Bill selection OR row prefill)
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedStudentIdForPay, setSelectedStudentIdForPay] = useState('');
  const [selectedBillIdForPay, setSelectedBillIdForPay] = useState('');
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState('');
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paymentMethod: 'Bank Transfer',
    paymentDate: new Date().toISOString().slice(0, 10),
    reference: '',
    notes: '',
  });
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Payment Adjustment & Reversal Modal States
  const [adjustTarget, setAdjustTarget] = useState<any | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    newAmount: '',
    reason: '',
    idempotencyKey: '',
  });
  const [reverseTarget, setReverseTarget] = useState<any | null>(null);
  const [reverseForm, setReverseForm] = useState({
    reason: '',
    idempotencyKey: '',
  });

  const loadFinanceData = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await apiFetch<any>('/api/principal/finance');
      setFinanceData(payload);
      const currentTerm = terms.find((t) => t.isCurrent) ?? terms[0];
      if (currentTerm) {
        setStructureForm((prev) => ({ ...prev, termId: prev.termId || String(currentTerm.id) }));
        setBulkForm((prev) => ({ ...prev, termId: prev.termId || String(currentTerm.id) }));
        setIndivForm((prev) => ({ ...prev, termId: prev.termId || String(currentTerm.id) }));
      }
      if (payload?.categories?.length > 0) {
        setStructureForm((prev) => ({
          ...prev,
          categoryId: prev.categoryId || String(payload.categories[0].id),
        }));
      }
    } catch (err) {
      onError(err);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, onError, terms]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  const outstandingBills = useMemo(
    () => (financeData?.bills ?? []).filter((b) => b.status !== 'paid' && b.balance > 0),
    [financeData?.bills]
  );

  const studentsWithOutstandingBills = useMemo(() => {
    const map = new Map<number, { studentId: number; studentName: string; studentCode: string; classLabel: string; count: number; outstanding: number }>();
    for (const b of outstandingBills) {
      const existing = map.get(b.studentId);
      const classLabel = b.className ? formatClassLabel(b.className, b.arm) : '';
      if (existing) {
        existing.count += 1;
        existing.outstanding += b.balance;
      } else {
        map.set(b.studentId, {
          studentId: b.studentId,
          studentName: b.studentName,
          studentCode: b.studentCode,
          classLabel,
          count: 1,
          outstanding: b.balance,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.studentName.localeCompare(b.studentName));
  }, [outstandingBills]);

  const studentOutstandingBills = useMemo(
    () =>
      outstandingBills.filter(
        (b) => !selectedStudentIdForPay || String(b.studentId) === selectedStudentIdForPay
      ),
    [outstandingBills, selectedStudentIdForPay]
  );

  const selectedPaymentBill = useMemo(
    () => outstandingBills.find((b) => String(b.id) === selectedBillIdForPay) ?? null,
    [outstandingBills, selectedBillIdForPay]
  );

  function openManualPaymentModal(bill?: any) {
    if (bill) {
      setSelectedStudentIdForPay(String(bill.studentId));
      setSelectedBillIdForPay(String(bill.id));
      setPaymentForm({
        amount: String(bill.balance),
        paymentMethod: 'Bank Transfer',
        paymentDate: new Date().toISOString().slice(0, 10),
        reference: '',
        notes: '',
      });
    } else {
      const firstStudent = studentsWithOutstandingBills[0];
      const firstBill = firstStudent
        ? outstandingBills.find((b) => b.studentId === firstStudent.studentId) ?? null
        : null;
      setSelectedStudentIdForPay(firstStudent ? String(firstStudent.studentId) : '');
      setSelectedBillIdForPay(firstBill ? String(firstBill.id) : '');
      setPaymentForm({
        amount: firstBill ? String(firstBill.balance) : '',
        paymentMethod: 'Cash',
        paymentDate: new Date().toISOString().slice(0, 10),
        reference: '',
        notes: '',
      });
    }
    setPaymentIdempotencyKey(createIdempotencyKey());
    setPaymentModalOpen(true);
  }

  const filteredBills = useMemo(() => {
    const bills = financeData?.bills ?? [];
    const q = billSearch.trim().toLowerCase();
    return bills.filter((b) => {
      if (billStatusFilter !== 'all' && b.status !== billStatusFilter) return false;
      if (billClassFilter && String(b.classId ?? '') !== billClassFilter) return false;
      if (billTermFilter && String(b.termId ?? '') !== billTermFilter) return false;
      if (!q) return true;
      return (
        String(b.studentName || '').toLowerCase().includes(q) ||
        String(b.studentCode || '').toLowerCase().includes(q) ||
        String(b.title || '').toLowerCase().includes(q)
      );
    });
  }, [financeData?.bills, billSearch, billStatusFilter, billClassFilter, billTermFilter]);

  const pagedBills = useMemo(() => {
    const start = (billsPage - 1) * PAGE_SIZE;
    return filteredBills.slice(start, start + PAGE_SIZE);
  }, [filteredBills, billsPage]);

  const totalBillPages = Math.max(1, Math.ceil(filteredBills.length / PAGE_SIZE));

  const filteredTransactions = useMemo(() => {
    const list = financeData?.transactions ?? [];
    const q = txSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        String(t.receiptNumber || '').toLowerCase().includes(q) ||
        String(t.studentName || '').toLowerCase().includes(q) ||
        String(t.studentCode || '').toLowerCase().includes(q) ||
        String(t.feeTitle || '').toLowerCase().includes(q) ||
        String(t.reference || '').toLowerCase().includes(q)
    );
  }, [financeData?.transactions, txSearch]);

  const pagedTransactions = useMemo(() => {
    const start = (txPage - 1) * PAGE_SIZE;
    return filteredTransactions.slice(start, start + PAGE_SIZE);
  }, [filteredTransactions, txPage]);

  const totalTxPages = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));

  const filteredStudentSummaries = useMemo(() => {
    const list = financeData?.studentSummaries ?? [];
    if (studentStatusFilter === 'all') return list;
    return list.filter((s) => s.status === studentStatusFilter);
  }, [financeData?.studentSummaries, studentStatusFilter]);

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-category', async () => {
      try {
        if (categoryForm.id) {
          await apiFetch(`/api/principal/fee-categories/${categoryForm.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: categoryForm.name,
              description: categoryForm.description,
              isCompulsoryDefault: categoryForm.isCompulsoryDefault,
            }),
          });
          onSuccess('Updated fee category.');
        } else {
          await apiFetch('/api/principal/fee-categories', {
            method: 'POST',
            body: JSON.stringify({
              name: categoryForm.name,
              description: categoryForm.description,
              isCompulsoryDefault: categoryForm.isCompulsoryDefault,
            }),
          });
          onSuccess(`Created fee category "${categoryForm.name}".`);
        }
        setCategoryForm({ id: null, name: '', description: '', isCompulsoryDefault: true });
        await loadFinanceData();
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleSaveStructure(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-structure', async () => {
      try {
        const payload = {
          categoryId: Number(structureForm.categoryId),
          classId: Number(structureForm.classId),
          termId: Number(structureForm.termId),
          title: structureForm.title,
          description: structureForm.description,
          amount: Number(structureForm.amount),
          dueDate: structureForm.dueDate,
          isCompulsory: structureForm.isCompulsory,
        };
        if (structureForm.id) {
          await apiFetch(`/api/principal/fee-structures/${structureForm.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          onSuccess('Updated fee structure (existing generated student bills remain unchanged).');
        } else {
          await apiFetch('/api/principal/fee-structures', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          onSuccess('Saved class fee structure.');
        }
        setStructureForm((prev) => ({
          ...prev,
          id: null,
          title: '',
          description: '',
          amount: '',
        }));
        await loadFinanceData();
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleGenerateClassBills(e: FormEvent) {
    e.preventDefault();
    await runWithLock('gen-class-bills', async () => {
      try {
        const result = await apiFetch<{
          billsCreated: number;
          skippedDuplicates: number;
          studentCount: number;
        }>('/api/principal/fees/generate-class', {
          method: 'POST',
          body: JSON.stringify({
            classId: Number(bulkForm.classId),
            termId: Number(bulkForm.termId),
            onlyCompulsory: bulkForm.onlyCompulsory,
          }),
        });
        onSuccess(
          `Generated ${result.billsCreated} student bill(s) across ${result.studentCount} student(s) (${result.skippedDuplicates} already billed skipped).`
        );
        await Promise.all([loadFinanceData(), onRefreshDashboard()]);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleCreateIndividualBill(e: FormEvent) {
    e.preventDefault();
    await runWithLock('issue-indiv-bill', async () => {
      try {
        await apiFetch('/api/principal/fees', {
          method: 'POST',
          body: JSON.stringify({
            studentId: Number(indivForm.studentId),
            termId: indivForm.termId ? Number(indivForm.termId) : null,
            categoryId: indivForm.categoryId ? Number(indivForm.categoryId) : null,
            title: indivForm.title,
            description: indivForm.description,
            amountDue: Number(indivForm.amountDue),
            dueDate: indivForm.dueDate,
            isCompulsory: indivForm.isCompulsory,
          }),
        });
        onSuccess(`Issued individual bill "${indivForm.title}".`);
        setIndivForm((prev) => ({ ...prev, title: '', description: '', amountDue: '' }));
        await Promise.all([loadFinanceData(), onRefreshDashboard()]);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleRecordManualPayment(e: FormEvent) {
    e.preventDefault();
    if (!selectedPaymentBill) return;
    await runWithLock('record-payment', async () => {
      setSubmittingPayment(true);
      try {
        const idemKey = paymentIdempotencyKey || createIdempotencyKey();
        const res = await apiFetch<{ transaction: { receiptNumber: string } }>(
          `/api/principal/fees/${selectedPaymentBill.id}/payment`,
          {
            method: 'POST',
            headers: {
              'X-Idempotency-Key': idemKey,
            },
            body: JSON.stringify({
              amount: Number(paymentForm.amount),
              paymentMethod: paymentForm.paymentMethod,
              paymentDate: paymentForm.paymentDate,
              reference: paymentForm.reference,
              notes: paymentForm.notes,
              idempotencyKey: idemKey,
            }),
          }
        );
        onSuccess(`Manual payment recorded. Official Receipt #${res.transaction.receiptNumber}.`);
        setPaymentModalOpen(false);
        await Promise.all([loadFinanceData(), onRefreshDashboard()]);
      } catch (err) {
        onError(err);
      } finally {
        setSubmittingPayment(false);
      }
    });
  }

  async function handleAdjustPayment(e: FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    await runWithLock('adjust-payment', async () => {
      try {
        const idemKey = adjustForm.idempotencyKey || createIdempotencyKey();
        const res = await apiFetch<{ adjustmentTransaction: { receiptNumber: string } }>(
          `/api/principal/payments/${adjustTarget.id}/adjust`,
          {
            method: 'POST',
            headers: { 'X-Idempotency-Key': idemKey },
            body: JSON.stringify({
              newAmount: Number(adjustForm.newAmount),
              reason: adjustForm.reason,
              idempotencyKey: idemKey,
            }),
          }
        );
        onSuccess(
          `Payment adjusted cleanly. Audit adjustment voucher: ${res.adjustmentTransaction.receiptNumber}.`
        );
        setAdjustTarget(null);
        await Promise.all([loadFinanceData(), onRefreshDashboard()]);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleReversePayment(e: FormEvent) {
    e.preventDefault();
    if (!reverseTarget) return;
    await runWithLock('reverse-payment', async () => {
      try {
        const idemKey = reverseForm.idempotencyKey || createIdempotencyKey();
        const res = await apiFetch<{ reversalTransaction: { receiptNumber: string } }>(
          `/api/principal/payments/${reverseTarget.id}/reverse`,
          {
            method: 'POST',
            headers: { 'X-Idempotency-Key': idemKey },
            body: JSON.stringify({
              reason: reverseForm.reason,
              idempotencyKey: idemKey,
            }),
          }
        );
        onSuccess(
          `Payment ${reverseTarget.receiptNumber} reversed. Reversal voucher: ${res.reversalTransaction.receiptNumber}.`
        );
        setReverseTarget(null);
        await Promise.all([loadFinanceData(), onRefreshDashboard()]);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleRetrieveReceipt(e: FormEvent) {
    e.preventDefault();
    const code = receiptLookupCode.trim();
    if (!code) return;
    await runWithLock('lookup-receipt', async () => {
      try {
        const res = await apiFetch<{ receipt: any }>(
          `/api/portal/receipts/${encodeURIComponent(code)}`
        );
        setRetrievedReceipt(res.receipt);
      } catch (err) {
        setRetrievedReceipt(null);
        onError(err);
      }
    });
  }

  if (loading && !financeData) {
    return (
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 text-sm text-[#64748B]">
        Loading school fees, class structures, and payment ledger...
      </div>
    );
  }

  const summary = financeData?.summary ?? {
    totalBilled: 0,
    totalCollected: 0,
    totalOutstanding: 0,
    paidCount: 0,
    partialCount: 0,
    unpaidCount: 0,
    fullyPaidStudentsCount: 0,
    partiallyPaidStudentsCount: 0,
    unpaidStudentsCount: 0,
    totalBilledStudentsCount: 0,
    transactionCount: 0,
    reversedCount: 0,
    adjustmentCount: 0,
  };

  return (
    <div className="space-y-6">
      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
          <p className="text-[11px] uppercase tracking-wider text-[#64748B]">Total Billed</p>
          <p className="font-serif text-2xl font-bold text-[#0F213E] mt-1 tabular-nums">
            {formatNaira(summary.totalBilled)}
          </p>
          <p className="text-xs text-[#64748B] mt-1">
            {financeData?.bills.length ?? 0} bill(s) · {summary.totalBilledStudentsCount ?? 0} student(s)
          </p>
        </div>
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
          <p className="text-[11px] uppercase tracking-wider text-[#64748B]">Total Collected</p>
          <p className="font-serif text-2xl font-bold text-[#065F46] mt-1 tabular-nums">
            {formatNaira(summary.totalCollected)}
          </p>
          <p className="text-xs text-[#64748B] mt-1">
            {summary.transactionCount} payment(s) · {summary.adjustmentCount ?? 0} adjustment(s)
          </p>
        </div>
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
          <p className="text-[11px] uppercase tracking-wider text-[#64748B]">Total Outstanding</p>
          <p className="font-serif text-2xl font-bold text-[#8A651D] mt-1 tabular-nums">
            {formatNaira(summary.totalOutstanding)}
          </p>
          <p className="text-xs text-[#64748B] mt-1">
            {summary.unpaidCount} unpaid · {summary.partialCount} partial bill(s)
          </p>
        </div>
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
          <p className="text-[11px] uppercase tracking-wider text-[#64748B]">
            Student Payment Status
          </p>
          <div className="grid grid-cols-3 gap-2 mt-2 text-center">
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-sm px-1.5 py-1">
              <p className="text-base font-bold text-[#065F46] tabular-nums">
                {summary.fullyPaidStudentsCount ?? 0}
              </p>
              <p className="text-[10px] text-[#065F46] font-medium">Fully Paid</p>
            </div>
            <div className="bg-[#FEF3C7] border border-[#FDE68A] rounded-sm px-1.5 py-1">
              <p className="text-base font-bold text-[#92400E] tabular-nums">
                {summary.partiallyPaidStudentsCount ?? 0}
              </p>
              <p className="text-[10px] text-[#92400E] font-medium">Partial</p>
            </div>
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-sm px-1.5 py-1">
              <p className="text-base font-bold text-[#991B1B] tabular-nums">
                {summary.unpaidStudentsCount ?? 0}
              </p>
              <p className="text-[10px] text-[#991B1B] font-medium">Unpaid</p>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'bills', label: 'Student Bills & Payments' },
            { id: 'history', label: 'Payment History & Receipts' },
            { id: 'reports', label: 'Collection Reports & Audit' },
            { id: 'generate', label: 'Generate Bills' },
            { id: 'structures', label: 'Class Fee Structures' },
            { id: 'categories', label: 'Fee Categories' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
                subTab === tab.id
                  ? 'bg-[#0F213E] text-[#FAF7F0]'
                  : 'text-[#475569] hover:bg-[#FAF7F0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <ActionButton
          variant="gold"
          size="sm"
          icon={<CreditCard className="w-3.5 h-3.5" />}
          disabled={outstandingBills.length === 0}
          onClick={() => openManualPaymentModal()}
        >
          Record Manual Payment
        </ActionButton>
      </div>

      {/* SUBTAB: BILLS & RECORD MANUAL PAYMENT */}
      {subTab === 'bills' && (
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                Student Fee Bills &amp; Manual Payment Recording
              </h2>
              <p className="text-xs text-[#64748B]">
                Record full or partial manual payments (Cash, Bank Transfer, or Other). Overpayments are blocked and every payment issues a permanent receipt.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                <input
                  value={billSearch}
                  onChange={(e) => {
                    setBillSearch(e.target.value);
                    setBillsPage(1);
                  }}
                  placeholder="Search student or fee..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-48"
                />
              </div>
              <select
                value={billStatusFilter}
                onChange={(e) => {
                  setBillStatusFilter(e.target.value as typeof billStatusFilter);
                  setBillsPage(1);
                }}
                className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">All Statuses</option>
                <option value="unpaid">Unpaid</option>
                <option value="partially_paid">Partially Paid</option>
                <option value="paid">Paid</option>
              </select>
              <select
                value={billClassFilter}
                onChange={(e) => {
                  setBillClassFilter(e.target.value);
                  setBillsPage(1);
                }}
                className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatClassLabel(c.name, c.arm)}
                  </option>
                ))}
              </select>
              <select
                value={billTermFilter}
                onChange={(e) => {
                  setBillTermFilter(e.target.value);
                  setBillsPage(1);
                }}
                className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="">All Terms</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                  <th className="py-2.5 pr-4">Student</th>
                  <th className="py-2.5 pr-4">Fee &amp; Period</th>
                  <th className="py-2.5 pr-4">Charged</th>
                  <th className="py-2.5 pr-4">Paid</th>
                  <th className="py-2.5 pr-4">Balance</th>
                  <th className="py-2.5 pr-4">Deadline</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0]">
                {pagedBills.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#64748B]">
                      No student bills match the active filters.
                    </td>
                  </tr>
                ) : (
                  pagedBills.map((bill) => {
                    const badge = normalizeStatusBadge(bill.status);
                    return (
                      <tr key={bill.id} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#0F213E]">{bill.studentName}</p>
                          <p className="text-[11px] text-[#64748B]">
                            {bill.studentCode}
                            {bill.className ? ` · ${formatClassLabel(bill.className, bill.arm)}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[#0F213E]">{bill.title}</p>
                          <p className="text-[11px] text-[#64748B]">
                            {bill.sessionName || 'Session'} · {bill.termName || 'General'} ·{' '}
                            {bill.isCompulsory === false ? 'Optional' : 'Compulsory'}
                          </p>
                        </td>
                        <td className="py-3 pr-4 tabular-nums font-medium">
                          {formatNaira(bill.amountDue)}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#065F46] font-semibold">
                          {formatNaira(bill.amountPaid)}
                        </td>
                        <td className="py-3 pr-4 tabular-nums font-semibold text-[#0F213E]">
                          {formatNaira(bill.balance)}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#475569]">{bill.dueDate}</td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-sm ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <ActionButton
                              variant="secondary"
                              size="sm"
                              icon={<Download className="w-3 h-3" />}
                              loading={isBusy(`prin-inv-${bill.id}`)}
                              loadingLabel="Preparing..."
                              onClick={() =>
                                void runWithLock(`prin-inv-${bill.id}`, async () => {
                                  await generateFeeInvoicePdf({
                                    billId: bill.id,
                                    studentName: bill.studentName,
                                    studentCode: bill.studentCode,
                                    className: bill.className,
                                    arm: bill.arm,
                                    sessionName: bill.sessionName,
                                    termName: bill.termName,
                                    categoryName: bill.categoryName,
                                    title: bill.title,
                                    description: bill.description,
                                    isCompulsory: bill.isCompulsory,
                                    amountDue: bill.amountDue,
                                    amountPaid: bill.amountPaid,
                                    status: bill.status,
                                    dueDate: bill.dueDate,
                                  });
                                })
                              }
                            >
                              Invoice
                            </ActionButton>
                            {bill.status !== 'paid' && (
                              <ActionButton
                                variant="primary"
                                size="sm"
                                icon={<CreditCard className="w-3 h-3" />}
                                onClick={() => openManualPaymentModal(bill)}
                              >
                                Record Payment
                              </ActionButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalBillPages > 1 && (
            <div className="flex items-center justify-between pt-3 border-t border-[#EFEAE0] text-xs text-[#64748B]">
              <span>
                Showing {(billsPage - 1) * PAGE_SIZE + 1}–
                {Math.min(billsPage * PAGE_SIZE, filteredBills.length)} of {filteredBills.length} bills
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={billsPage <= 1}
                  onClick={() => setBillsPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border border-[#CBD5E1] rounded-sm disabled:opacity-40"
                >
                  Previous
                </button>
                <span>
                  Page {billsPage} / {totalBillPages}
                </span>
                <button
                  type="button"
                  disabled={billsPage >= totalBillPages}
                  onClick={() => setBillsPage((p) => Math.min(totalBillPages, p + 1))}
                  className="px-2.5 py-1 border border-[#CBD5E1] rounded-sm disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB: PAYMENT HISTORY, RECEIPTS, REVERSALS & ADJUSTMENTS */}
      {subTab === 'history' && (
        <div className="space-y-6">
          {/* Direct Server Receipt Lookup */}
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                  Retrieve Official Receipt by Number
                </h3>
                <p className="text-xs text-[#64748B]">
                  Enter a receipt or voucher number (e.g. DLC-RCT-...) to retrieve, download PDF, or print.
                </p>
              </div>
              <form onSubmit={handleRetrieveReceipt} className="flex items-center gap-2">
                <input
                  value={receiptLookupCode}
                  onChange={(e) => setReceiptLookupCode(e.target.value)}
                  placeholder="Receipt # (e.g. DLC-RCT-...)"
                  className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-56 font-mono"
                />
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isBusy('lookup-receipt')}
                  loadingLabel="Retrieving..."
                >
                  Retrieve Receipt
                </ActionButton>
              </form>
            </div>

            {retrievedReceipt && (
              <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="font-mono font-bold text-[#0F213E]">
                    {retrievedReceipt.receiptNumber} · {retrievedReceipt.studentName} ({retrievedReceipt.studentCode})
                  </p>
                  <p className="text-[#475569]">
                    {retrievedReceipt.feeTitle} · {retrievedReceipt.paymentMethod} · {retrievedReceipt.paymentDate} ·{' '}
                    <strong className="text-[#0F213E]">{formatNaira(retrievedReceipt.amount)}</strong> · Outstanding Balance:{' '}
                    <strong>{formatNaira(retrievedReceipt.outstandingBalance)}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <ActionButton
                    variant="primary"
                    size="sm"
                    icon={<Download className="w-3 h-3" />}
                    loading={isBusy('lookup-dl')}
                    loadingLabel="Saving..."
                    onClick={() =>
                      void runWithLock('lookup-dl', async () => {
                        await generatePaymentReceiptPdf(retrievedReceipt);
                      })
                    }
                  >
                    Download PDF
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Printer className="w-3 h-3" />}
                    loading={isBusy('lookup-prt')}
                    loadingLabel="Printing..."
                    onClick={() =>
                      void runWithLock('lookup-prt', async () => {
                        await printPaymentReceipt(retrievedReceipt);
                      })
                    }
                  >
                    Print
                  </ActionButton>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Immutable Payment Ledger &amp; Receipts
                </h2>
                <p className="text-xs text-[#64748B]">
                  Completed payments are never deleted or overwritten. Use Adjust or Reverse to create audited ledger adjustments or reversal vouchers.
                </p>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                <input
                  value={txSearch}
                  onChange={(e) => {
                    setTxSearch(e.target.value);
                    setTxPage(1);
                  }}
                  placeholder="Search receipt #, student, ref..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-60"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                    <th className="py-2.5 pr-4">Receipt / Voucher #</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 pr-4">Bill</th>
                    <th className="py-2.5 pr-4">Method &amp; Ref</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Receipts &amp; Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {pagedTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#64748B]">
                        No payment transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    pagedTransactions.map((tx) => {
                      const isOriginalPayment = (tx.transactionType || 'payment') === 'payment';
                      const isReversed = tx.status === 'reversed';
                      const isReversalEntry = tx.transactionType === 'reversal';
                      const isAdjustmentEntry = tx.transactionType === 'adjustment';
                      const hasAdjustment =
                        isOriginalPayment &&
                        !isReversed &&
                        typeof tx.effectiveAmount === 'number' &&
                        tx.effectiveAmount !== tx.amount;
                      const receiptInput = {
                        receiptNumber: tx.receiptNumber,
                        paymentDate: tx.paymentDate,
                        paymentMethod: tx.paymentMethod,
                        amount: tx.amount,
                        effectiveAmount: tx.effectiveAmount,
                        reference: tx.reference,
                        notes: tx.notes,
                        transactionType: tx.transactionType,
                        status: tx.status,
                        reversalReason: tx.reversalReason,
                        studentName: tx.studentName,
                        studentCode: tx.studentCode,
                        className: tx.className,
                        arm: tx.arm,
                        feeTitle: tx.feeTitle,
                        sessionName: tx.sessionName,
                        termName: tx.termName,
                        feeAmountDue: tx.feeAmountDue,
                        feeAmountPaid: tx.feeAmountPaid,
                        recordedByName: tx.recordedByName,
                      };

                      return (
                        <tr key={tx.id} className={isReversed ? 'bg-[#FEF2F2]/40' : ''}>
                          <td className="py-3 pr-4 font-mono font-semibold text-[#0F213E]">
                            {tx.receiptNumber}
                          </td>
                          <td className="py-3 pr-4 tabular-nums text-[#475569]">{tx.paymentDate}</td>
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-[#0F213E]">{tx.studentName}</p>
                            <p className="text-[11px] text-[#64748B]">{tx.studentCode}</p>
                          </td>
                          <td className="py-3 pr-4">
                            <p className="font-medium text-[#0F213E]">{tx.feeTitle}</p>
                            <p className="text-[11px] text-[#64748B]">
                              {tx.sessionName || 'Session'} · {tx.termName || 'General'}
                            </p>
                            {tx.notes && (
                              <p className="text-[11px] text-[#475569] mt-0.5">{tx.notes}</p>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <p className="font-medium">{tx.paymentMethod}</p>
                            <p className="text-[11px] text-[#64748B]">{tx.reference || '—'}</p>
                          </td>
                          <td className="py-3 pr-4 tabular-nums">
                            <p
                              className={`font-bold ${
                                isReversed
                                  ? 'line-through text-[#991B1B]'
                                  : tx.amount < 0
                                    ? 'text-[#991B1B]'
                                    : 'text-[#065F46]'
                              }`}
                            >
                              {formatNaira(tx.amount)}
                            </p>
                            {hasAdjustment && (
                              <p className="text-[11px] text-[#8A651D] font-semibold">
                                Effective: {formatNaira(tx.effectiveAmount)}
                              </p>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-sm ${
                                isReversed || isReversalEntry
                                  ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                                  : isAdjustmentEntry
                                    ? 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                                    : 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                              }`}
                            >
                              {isReversalEntry
                                ? 'Reversal Voucher'
                                : isAdjustmentEntry
                                  ? 'Adjustment'
                                  : isReversed
                                    ? 'Reversed'
                                    : 'Completed'}
                            </span>
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <ActionButton
                                variant="secondary"
                                size="sm"
                                icon={<Download className="w-3 h-3" />}
                                loading={isBusy(`prin-rct-dl-${tx.id}`)}
                                loadingLabel="Saving..."
                                onClick={() =>
                                  void runWithLock(`prin-rct-dl-${tx.id}`, async () => {
                                    await generatePaymentReceiptPdf(receiptInput);
                                  })
                                }
                              >
                                PDF
                              </ActionButton>
                              <ActionButton
                                variant="secondary"
                                size="sm"
                                icon={<Printer className="w-3 h-3" />}
                                loading={isBusy(`prin-rct-prt-${tx.id}`)}
                                loadingLabel="Printing..."
                                onClick={() =>
                                  void runWithLock(`prin-rct-prt-${tx.id}`, async () => {
                                    await printPaymentReceipt(receiptInput);
                                  })
                                }
                              >
                                Print
                              </ActionButton>
                              {isOriginalPayment && !isReversed && (
                                <>
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    icon={<SlidersHorizontal className="w-3 h-3" />}
                                    onClick={() => {
                                      setAdjustTarget(tx);
                                      setAdjustForm({
                                        newAmount: String(tx.effectiveAmount ?? tx.amount),
                                        reason: '',
                                        idempotencyKey: createIdempotencyKey(),
                                      });
                                    }}
                                  >
                                    Adjust
                                  </ActionButton>
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className="text-[#991B1B] hover:bg-[#FEF2F2]"
                                    icon={<RotateCcw className="w-3 h-3" />}
                                    onClick={() => {
                                      setReverseTarget(tx);
                                      setReverseForm({
                                        reason: '',
                                        idempotencyKey: createIdempotencyKey(),
                                      });
                                    }}
                                  >
                                    Reverse
                                  </ActionButton>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {totalTxPages > 1 && (
              <div className="flex items-center justify-between pt-3 border-t border-[#EFEAE0] text-xs text-[#64748B]">
                <span>
                  Page {txPage} of {totalTxPages} ({filteredTransactions.length} transactions)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={txPage <= 1}
                    onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 border border-[#CBD5E1] rounded-sm disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={txPage >= totalTxPages}
                    onClick={() => setTxPage((p) => Math.min(totalTxPages, p + 1))}
                    className="px-2.5 py-1 border border-[#CBD5E1] rounded-sm disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB: COLLECTION REPORTS & FINANCIAL AUDIT HISTORY */}
      {subTab === 'reports' && (
        <div className="space-y-6">
          {/* Student Status Breakdown */}
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Student Payment Status Summary
                </h2>
                <p className="text-xs text-[#64748B]">
                  {summary.fullyPaidStudentsCount ?? 0} Fully Paid · {summary.partiallyPaidStudentsCount ?? 0} Partially Paid · {summary.unpaidStudentsCount ?? 0} Unpaid student(s)
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {[
                  { id: 'all', label: `All (${summary.totalBilledStudentsCount ?? 0})` },
                  { id: 'paid', label: `Fully Paid (${summary.fullyPaidStudentsCount ?? 0})` },
                  { id: 'partially_paid', label: `Partially Paid (${summary.partiallyPaidStudentsCount ?? 0})` },
                  { id: 'unpaid', label: `Unpaid (${summary.unpaidStudentsCount ?? 0})` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStudentStatusFilter(opt.id as typeof studentStatusFilter)}
                    className={`px-3 py-1.5 rounded-sm font-semibold border ${
                      studentStatusFilter === opt.id
                        ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                        : 'bg-[#FAF7F0] text-[#475569] border-[#CBD5E1]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                    <th className="py-2 pr-4">Student</th>
                    <th className="py-2 pr-4">Class</th>
                    <th className="py-2 pr-4">Bills</th>
                    <th className="py-2 pr-4">Total Billed</th>
                    <th className="py-2 pr-4">Total Paid</th>
                    <th className="py-2 pr-4">Outstanding</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {filteredStudentSummaries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#64748B]">
                        No billed students in this category.
                      </td>
                    </tr>
                  ) : (
                    filteredStudentSummaries.map((st) => {
                      const badge = normalizeStatusBadge(st.status);
                      return (
                        <tr key={st.studentId}>
                          <td className="py-2.5 pr-4">
                            <span className="font-semibold text-[#0F213E]">{st.studentName}</span>{' '}
                            <span className="text-[11px] text-[#64748B]">({st.studentCode})</span>
                          </td>
                          <td className="py-2.5 pr-4">{st.classLabel}</td>
                          <td className="py-2.5 pr-4 tabular-nums">{st.billCount}</td>
                          <td className="py-2.5 pr-4 tabular-nums">{formatNaira(st.totalBilled)}</td>
                          <td className="py-2.5 pr-4 tabular-nums font-semibold text-[#065F46]">
                            {formatNaira(st.totalPaid)}
                          </td>
                          <td className="py-2.5 pr-4 tabular-nums font-semibold text-[#8A651D]">
                            {formatNaira(st.totalOutstanding)}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-sm ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Collection Summary by Class (All 12 Classes) */}
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
              Collection Summary by Class
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Class</th>
                    <th className="py-2 pr-3">Enrolled</th>
                    <th className="py-2 pr-3">Fully Paid</th>
                    <th className="py-2 pr-3">Partial</th>
                    <th className="py-2 pr-3">Unpaid</th>
                    <th className="py-2 pr-3">Total Billed</th>
                    <th className="py-2 pr-3">Collected</th>
                    <th className="py-2 pr-3">Outstanding</th>
                    <th className="py-2 text-right">Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {(financeData?.reports?.byClass ?? []).map((row) => (
                    <tr key={row.classId}>
                      <td className="py-2.5 pr-3 font-semibold text-[#0F213E]">{row.classLabel}</td>
                      <td className="py-2.5 pr-3 tabular-nums">{row.totalStudents}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#065F46] font-semibold">
                        {row.fullyPaidStudents}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#92400E] font-semibold">
                        {row.partiallyPaidStudents}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#991B1B] font-semibold">
                        {row.unpaidStudents}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{formatNaira(row.totalBilled)}</td>
                      <td className="py-2.5 pr-3 tabular-nums font-semibold text-[#065F46]">
                        {formatNaira(row.totalCollected)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums font-semibold text-[#8A651D]">
                        {formatNaira(row.totalOutstanding)}
                      </td>
                      <td className="py-2.5 text-right tabular-nums font-semibold">
                        {row.collectionRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Collection Summaries by Term & Session */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
              <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                Collection Summary by Term
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                      <th className="py-2 pr-3">Term &amp; Session</th>
                      <th className="py-2 pr-3">Billed</th>
                      <th className="py-2 pr-3">Collected</th>
                      <th className="py-2 pr-3">Outstanding</th>
                      <th className="py-2 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {(financeData?.reports?.byTerm ?? []).map((row) => (
                      <tr key={row.termId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-[#0F213E]">
                            {row.termName}
                            {row.isCurrent ? ' (Current)' : ''}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {row.sessionName} · {row.fullyPaidStudents} paid / {row.billedStudents} student(s)
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{formatNaira(row.totalBilled)}</td>
                        <td className="py-2.5 pr-3 tabular-nums text-[#065F46] font-semibold">
                          {formatNaira(row.totalCollected)}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-[#8A651D] font-semibold">
                          {formatNaira(row.totalOutstanding)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums font-semibold">
                          {row.collectionRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
              <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                Collection Summary by Academic Session
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                      <th className="py-2 pr-3">Academic Session</th>
                      <th className="py-2 pr-3">Billed</th>
                      <th className="py-2 pr-3">Collected</th>
                      <th className="py-2 pr-3">Outstanding</th>
                      <th className="py-2 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {(financeData?.reports?.bySession ?? []).map((row) => (
                      <tr key={row.sessionId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-[#0F213E]">
                            {row.sessionName}
                            {row.isCurrent ? ' (Current)' : ''}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {row.fullyPaidStudents} paid / {row.billedStudents} student(s)
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{formatNaira(row.totalBilled)}</td>
                        <td className="py-2.5 pr-3 tabular-nums text-[#065F46] font-semibold">
                          {formatNaira(row.totalCollected)}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-[#8A651D] font-semibold">
                          {formatNaira(row.totalOutstanding)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums font-semibold">
                          {row.collectionRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Financial Audit History */}
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#8A651D]" />
              <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                Billing &amp; Payment Audit History
              </h3>
            </div>
            {(financeData?.financialAuditLogs ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">No financial audit activity logged yet.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
                {(financeData?.financialAuditLogs ?? []).map((log) => (
                  <div key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="inline-block px-2 py-0.5 mr-2 text-[10px] font-semibold bg-[#FAF7F0] border border-[#E4DFD5] rounded-sm text-[#0F213E]">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[#0F213E] font-medium">{log.details}</span>
                      {log.actorName && (
                        <span className="text-[#64748B] ml-2">· by {log.actorName}</span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#64748B] font-mono">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB: GENERATE CLASS & INDIVIDUAL BILLS */}
      {subTab === 'generate' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
              Generate Class Bills from Fee Structure
            </h2>
            <p className="text-xs text-[#64748B]">
              Applies active fee structures for the chosen class and term to every enrolled student. Existing structure bills are skipped automatically to avoid duplicates.
            </p>
            <form onSubmit={handleGenerateClassBills} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">Class</label>
                <select
                  required
                  value={bulkForm.classId}
                  onChange={(e) => setBulkForm({ ...bulkForm, classId: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select Class...</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatClassLabel(c.name, c.arm)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">Academic Term</label>
                <select
                  required
                  value={bulkForm.termId}
                  onChange={(e) => setBulkForm({ ...bulkForm, termId: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select Term...</option>
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={bulkForm.onlyCompulsory}
                  onChange={(e) => setBulkForm({ ...bulkForm, onlyCompulsory: e.target.checked })}
                />
                <span>Generate compulsory fees only (exclude optional levies)</span>
              </label>
              <ActionButton
                type="submit"
                variant="primary"
                size="md"
                loading={isBusy('gen-class-bills')}
                loadingLabel="Generating Bills..."
              >
                Generate Class Bills
              </ActionButton>
            </form>
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
              Assign Individual Student Bill
            </h2>
            <p className="text-xs text-[#64748B]">
              Use this for student-specific charges, optional excursions, or special examination levies.
            </p>
            <form onSubmit={handleCreateIndividualBill} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  required
                  value={indivForm.studentId}
                  onChange={(e) => setIndivForm({ ...indivForm, studentId: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select Student...</option>
                  {studentsList.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.firstName} {st.lastName} ({st.studentCode})
                    </option>
                  ))}
                </select>
                <select
                  value={indivForm.termId}
                  onChange={(e) => setIndivForm({ ...indivForm, termId: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select Term...</option>
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={indivForm.categoryId}
                  onChange={(e) => setIndivForm({ ...indivForm, categoryId: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Optional Category...</option>
                  {(financeData?.categories ?? []).map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Fee Title (e.g. Cultural Day Levy)"
                  value={indivForm.title}
                  onChange={(e) => setIndivForm({ ...indivForm, title: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Amount (₦)"
                  value={indivForm.amountDue}
                  onChange={(e) => setIndivForm({ ...indivForm, amountDue: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
                <input
                  type="date"
                  required
                  value={indivForm.dueDate}
                  onChange={(e) => setIndivForm({ ...indivForm, dueDate: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <input
                placeholder="Fee description / notes (optional)"
                value={indivForm.description}
                onChange={(e) => setIndivForm({ ...indivForm, description: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
              <label className="flex items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={indivForm.isCompulsory}
                  onChange={(e) => setIndivForm({ ...indivForm, isCompulsory: e.target.checked })}
                />
                <span>Compulsory fee</span>
              </label>
              <ActionButton
                type="submit"
                variant="primary"
                size="md"
                loading={isBusy('issue-indiv-bill')}
                loadingLabel="Issuing Bill..."
              >
                Issue Individual Bill
              </ActionButton>
            </form>
          </div>
        </div>
      )}

      {/* SUBTAB: CLASS FEE STRUCTURES */}
      {subTab === 'structures' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
              {structureForm.id ? 'Edit Class Fee Structure' : 'Create Class Fee Structure'}
            </h2>
            <p className="text-xs text-[#8A651D] bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-2.5">
              Editing future fee structures will not alter previously generated student bills.
            </p>
            <form onSubmit={handleSaveStructure} className="space-y-3">
              <select
                required
                value={structureForm.categoryId}
                onChange={(e) => {
                  const catId = e.target.value;
                  const cat = (financeData?.categories ?? []).find((c) => String(c.id) === catId);
                  setStructureForm((prev) => ({
                    ...prev,
                    categoryId: catId,
                    title: prev.title || (cat ? cat.name : ''),
                    isCompulsory: cat ? Boolean(cat.isCompulsoryDefault) : prev.isCompulsory,
                  }));
                }}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="">Select Fee Category...</option>
                {(financeData?.categories ?? []).map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
              <select
                required
                value={structureForm.classId}
                onChange={(e) => setStructureForm({ ...structureForm, classId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="">Select Class...</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatClassLabel(c.name, c.arm)}
                  </option>
                ))}
              </select>
              <select
                required
                value={structureForm.termId}
                onChange={(e) => setStructureForm({ ...structureForm, termId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="">Select Term...</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Fee Display Title"
                value={structureForm.title}
                onChange={(e) => setStructureForm({ ...structureForm, title: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Amount (₦)"
                  value={structureForm.amount}
                  onChange={(e) => setStructureForm({ ...structureForm, amount: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
                <input
                  type="date"
                  required
                  value={structureForm.dueDate}
                  onChange={(e) => setStructureForm({ ...structureForm, dueDate: e.target.value })}
                  className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <input
                placeholder="Optional description"
                value={structureForm.description}
                onChange={(e) => setStructureForm({ ...structureForm, description: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={structureForm.isCompulsory}
                  onChange={(e) =>
                    setStructureForm({ ...structureForm, isCompulsory: e.target.checked })
                  }
                />
                <span>Compulsory fee</span>
              </label>
              <div className="flex gap-2">
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isBusy('save-structure')}
                  loadingLabel="Saving..."
                >
                  {structureForm.id ? 'Save Changes' : 'Save Structure'}
                </ActionButton>
                {structureForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setStructureForm({
                        id: null,
                        categoryId: '',
                        classId: '',
                        termId: '',
                        title: '',
                        description: '',
                        amount: '',
                        dueDate: new Date().toISOString().slice(0, 10),
                        isCompulsory: true,
                      })
                    }
                    className="px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="lg:col-span-2 bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
              Configured Class Fee Structures
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Class</th>
                    <th className="py-2 pr-3">Fee &amp; Category</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {(financeData?.structures ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#64748B]">
                        No class fee structures configured yet. Create one on the left.
                      </td>
                    </tr>
                  ) : (
                    (financeData?.structures ?? []).map((st) => (
                      <tr key={st.id}>
                        <td className="py-2.5 pr-3 font-semibold text-[#0F213E]">
                          {formatClassLabel(st.className, st.arm)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-[#0F213E]">{st.title}</p>
                          <p className="text-[11px] text-[#64748B]">{st.categoryName}</p>
                        </td>
                        <td className="py-2.5 pr-3 text-[#475569]">
                          {st.sessionName} · {st.termName}
                          <br />
                          <span className="text-[11px]">Due {st.dueDate}</span>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums font-bold text-[#0F213E]">
                          {formatNaira(st.amount)}
                        </td>
                        <td className="py-2.5 pr-3">
                          {st.isCompulsory ? 'Compulsory' : 'Optional'}
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setStructureForm({
                                  id: st.id,
                                  categoryId: String(st.categoryId),
                                  classId: String(st.classId),
                                  termId: String(st.termId),
                                  title: st.title,
                                  description: st.description || '',
                                  amount: String(st.amount),
                                  dueDate: st.dueDate,
                                  isCompulsory: Boolean(st.isCompulsory),
                                })
                              }
                              className="text-[#0F213E] underline"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={isBusy(`del-structure-${st.id}`)}
                              onClick={() =>
                                setConfirmDialog({
                                  lockKey: `del-structure-${st.id}`,
                                  title: 'Remove Fee Structure',
                                  message: `Remove "${st.title}" for ${formatClassLabel(st.className, st.arm)}? Existing student bills already issued will remain unchanged.`,
                                  confirmLabel: 'Remove Structure',
                                  loadingLabel: 'Removing...',
                                  danger: true,
                                  onConfirm: async () => {
                                    await runWithLock(`del-structure-${st.id}`, async () => {
                                      try {
                                        await apiFetch(`/api/principal/fee-structures/${st.id}`, {
                                          method: 'DELETE',
                                        });
                                        onSuccess('Removed fee structure (historical bills untouched).');
                                        setConfirmDialog(null);
                                        await loadFinanceData();
                                      } catch (err) {
                                        onError(err);
                                      }
                                    });
                                  },
                                })
                              }
                              className="text-[#991B1B] underline disabled:opacity-50"
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB: FEE CATEGORIES */}
      {subTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
              {categoryForm.id ? 'Edit Fee Category' : 'Add Custom Fee Category'}
            </h2>
            <form onSubmit={handleSaveCategory} className="space-y-3">
              <input
                required
                placeholder="Category Name (e.g. Excursion Levy)"
                value={categoryForm.name}
                onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
              <textarea
                rows={2}
                placeholder="Description (optional)"
                value={categoryForm.description}
                onChange={(e) => setCategoryForm({ ...categoryForm, description: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={categoryForm.isCompulsoryDefault}
                  onChange={(e) =>
                    setCategoryForm({ ...categoryForm, isCompulsoryDefault: e.target.checked })
                  }
                />
                <span>Compulsory by default</span>
              </label>
              <div className="flex gap-2">
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isBusy('save-category')}
                  loadingLabel="Saving..."
                >
                  {categoryForm.id ? 'Update Category' : 'Create Category'}
                </ActionButton>
                {categoryForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setCategoryForm({
                        id: null,
                        name: '',
                        description: '',
                        isCompulsoryDefault: true,
                      })
                    }
                    className="px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="lg:col-span-2 bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
            <h3 className="font-serif text-lg font-semibold text-[#0F213E]">School Fee Categories</h3>
            <div className="divide-y divide-[#EFEAE0]">
              {(financeData?.categories ?? []).map((cat) => (
                <div key={cat.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-[#0F213E]">{cat.name}</p>
                    <p className="text-xs text-[#64748B]">
                      {cat.description || 'School fee category'} ·{' '}
                      {cat.isCompulsoryDefault ? 'Default Compulsory' : 'Default Optional'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setCategoryForm({
                          id: cat.id,
                          name: cat.name,
                          description: cat.description || '',
                          isCompulsoryDefault: Boolean(cat.isCompulsoryDefault),
                        })
                      }
                      className="text-[#0F213E] underline"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={isBusy(`del-category-${cat.id}`)}
                      onClick={() =>
                        setConfirmDialog({
                          lockKey: `del-category-${cat.id}`,
                          title: 'Delete Fee Category',
                          message: `Delete fee category "${cat.name}"? Existing student bills will not be deleted.`,
                          confirmLabel: 'Delete Category',
                          loadingLabel: 'Deleting...',
                          danger: true,
                          onConfirm: async () => {
                            await runWithLock(`del-category-${cat.id}`, async () => {
                              try {
                                await apiFetch(`/api/principal/fee-categories/${cat.id}`, {
                                  method: 'DELETE',
                                });
                                onSuccess(`Deleted category "${cat.name}".`);
                                setConfirmDialog(null);
                                await loadFinanceData();
                              } catch (err) {
                                onError(err);
                              }
                            });
                          },
                        })
                      }
                      className="text-[#991B1B] underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MANUAL PAYMENT MODAL (Student + Outstanding Bill + Amount + Method + Date + Ref + Notes) */}
      {paymentModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0F213E]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="border-b border-[#EFEAE0] pb-3">
              <p className="text-[11px] uppercase tracking-wider text-[#8A651D] font-semibold">
                Record Manual Fee Payment (NGN)
              </p>
              <h3 className="font-serif text-lg font-bold text-[#0F213E] mt-0.5">
                Bursary Payment Entry
              </h3>
            </div>

            <form onSubmit={handleRecordManualPayment} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">Student</label>
                <select
                  required
                  value={selectedStudentIdForPay}
                  onChange={(e) => {
                    const nextStudentId = e.target.value;
                    setSelectedStudentIdForPay(nextStudentId);
                    const nextBill =
                      outstandingBills.find((b) => String(b.studentId) === nextStudentId) ?? null;
                    setSelectedBillIdForPay(nextBill ? String(nextBill.id) : '');
                    setPaymentForm((prev) => ({
                      ...prev,
                      amount: nextBill ? String(nextBill.balance) : '',
                    }));
                    setPaymentIdempotencyKey(createIdempotencyKey());
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select student with outstanding bill...</option>
                  {studentsWithOutstandingBills.map((st) => (
                    <option key={st.studentId} value={st.studentId}>
                      {st.studentName} ({st.studentCode}
                      {st.classLabel ? ` · ${st.classLabel}` : ''}) — Owing {formatNaira(st.outstanding)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Outstanding Bill
                </label>
                <select
                  required
                  value={selectedBillIdForPay}
                  onChange={(e) => {
                    const nextBillId = e.target.value;
                    setSelectedBillIdForPay(nextBillId);
                    const found = outstandingBills.find((b) => String(b.id) === nextBillId);
                    setPaymentForm((prev) => ({
                      ...prev,
                      amount: found ? String(found.balance) : '',
                    }));
                    setPaymentIdempotencyKey(createIdempotencyKey());
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="">Select outstanding bill...</option>
                  {studentOutstandingBills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.termName || 'General'}) — Balance: {formatNaira(b.balance)}
                    </option>
                  ))}
                </select>
              </div>

              {selectedPaymentBill && (
                <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-2.5 text-xs flex justify-between">
                  <span className="text-[#475569]">
                    Charged: {formatNaira(selectedPaymentBill.amountDue)} · Paid:{' '}
                    {formatNaira(selectedPaymentBill.amountPaid)}
                  </span>
                  <strong className="text-[#0F213E] tabular-nums">
                    Balance: {formatNaira(selectedPaymentBill.balance)}
                  </strong>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Amount Received (₦)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={selectedPaymentBill?.balance || undefined}
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentForm.paymentMethod}
                    onChange={(e) =>
                      setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentForm.paymentDate}
                    onChange={(e) =>
                      setPaymentForm({ ...paymentForm, paymentDate: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Transaction Reference (optional)
                </label>
                <input
                  placeholder="e.g. GTB-TRF-88241"
                  value={paymentForm.reference}
                  onChange={(e) => setPaymentForm({ ...paymentForm, reference: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Notes (optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Paid by parent / guardian at bursary..."
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submittingPayment || isBusy('record-payment')}
                  onClick={() => setPaymentModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-[#CBD5E1] rounded-md disabled:opacity-50"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!selectedPaymentBill}
                  loading={submittingPayment || isBusy('record-payment')}
                  loadingLabel="Recording Payment..."
                >
                  Confirm &amp; Issue Receipt
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADJUST PAYMENT MODAL */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0F213E]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="border-b border-[#EFEAE0] pb-3">
              <p className="text-[11px] uppercase tracking-wider text-[#8A651D] font-semibold">
                Audited Payment Adjustment
              </p>
              <h3 className="font-serif text-lg font-bold text-[#0F213E] mt-0.5">
                Adjust Receipt {adjustTarget.receiptNumber}
              </h3>
              <p className="text-xs text-[#475569] mt-1">
                {adjustTarget.studentName} · {adjustTarget.feeTitle}
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                Current Effective Amount:{' '}
                <strong>{formatNaira(adjustTarget.effectiveAmount ?? adjustTarget.amount)}</strong> ·
                Bill Charged: <strong>{formatNaira(adjustTarget.feeAmountDue)}</strong>
              </p>
            </div>
            <p className="text-xs text-[#475569] bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-2.5">
              Original receipt records are never deleted or overwritten. Saving creates a separate audited adjustment voucher.
            </p>
            <form onSubmit={handleAdjustPayment} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Corrected Payment Amount (₦)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={adjustForm.newAmount}
                  onChange={(e) => setAdjustForm({ ...adjustForm, newAmount: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Reason for Adjustment (required)
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={2}
                  placeholder="Explain correction (e.g. teller slip verified ₦25,000 instead of ₦20,000)..."
                  value={adjustForm.reason}
                  onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isBusy('adjust-payment')}
                  onClick={() => setAdjustTarget(null)}
                  className="px-4 py-2 text-xs font-semibold border border-[#CBD5E1] rounded-md disabled:opacity-50"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isBusy('adjust-payment')}
                  loadingLabel="Adjusting..."
                >
                  Save Adjustment Voucher
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REVERSE PAYMENT MODAL */}
      {reverseTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0F213E]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="border-b border-[#EFEAE0] pb-3">
              <p className="text-[11px] uppercase tracking-wider text-[#991B1B] font-semibold">
                Reverse Recorded Payment
              </p>
              <h3 className="font-serif text-lg font-bold text-[#0F213E] mt-0.5">
                Reverse Receipt {reverseTarget.receiptNumber}
              </h3>
              <p className="text-xs text-[#475569] mt-1">
                {reverseTarget.studentName} · {reverseTarget.feeTitle} · Effective Amount:{' '}
                <strong className="text-[#991B1B]">
                  {formatNaira(reverseTarget.effectiveAmount ?? reverseTarget.amount)}
                </strong>
              </p>
            </div>
            <p className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md p-2.5">
              This marks the original receipt as Reversed and creates a compensating reversal voucher in the ledger so the student&apos;s outstanding balance is restored cleanly.
            </p>
            <form onSubmit={handleReversePayment} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1">
                  Reason for Reversal (required)
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={2}
                  placeholder="Explain why this transaction is being reversed (e.g. bank transfer bounced / recorded on wrong student)..."
                  value={reverseForm.reason}
                  onChange={(e) => setReverseForm({ ...reverseForm, reason: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isBusy('reverse-payment')}
                  onClick={() => setReverseTarget(null)}
                  className="px-4 py-2 text-xs font-semibold border border-[#CBD5E1] rounded-md disabled:opacity-50"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="danger"
                  size="sm"
                  loading={isBusy('reverse-payment')}
                  loadingLabel="Reversing..."
                >
                  Confirm Payment Reversal
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDialog && (
        <ConfirmModal
          isOpen
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          loadingLabel={confirmDialog.loadingLabel}
          danger={confirmDialog.danger}
          loading={isBusy(confirmDialog.lockKey)}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={confirmDialog.onConfirm}
        />
      )}
    </div>
  );
}

// ============================================================================
// 2. PRINCIPAL ANNOUNCEMENTS, GALLERY, DOCUMENTS & NOTIFICATIONS PANEL
// ============================================================================

export function PrincipalMediaContentPanel({
  apiFetch,
  token,
  contentData,
  classes,
  onSuccess,
  onError,
  onRefreshAll,
}: {
  apiFetch: ApiFetchFn;
  token: string | null;
  contentData: {
    announcements: any[];
    gallery: any[];
    documents: any[];
  };
  classes: Array<{ id: number; name: string; arm: string }>;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onRefreshAll: () => Promise<void>;
}) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [confirmDialog, setConfirmDialog] = useState<{
    lockKey: string;
    title: string;
    message: string;
    confirmLabel: string;
    loadingLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Announcement state
  const [editingAnnId, setEditingAnnId] = useState<number | null>(null);
  const [annForm, setAnnForm] = useState({
    title: '',
    summary: '',
    body: '',
    category: 'General',
    audience: 'all',
    targetClassIds: [] as number[],
    priority: 'normal' as 'normal' | 'high' | 'urgent',
    startDate: '',
    expiresAt: '',
    isBanner: false,
    isPublished: true,
    imageData: '',
    imageMimeType: '',
    imagePreviewUrl: '',
    removeImage: false,
  });

  // Batch gallery state
  const [stagedPhotos, setStagedPhotos] = useState<
    Array<{
      tempId: string;
      title: string;
      caption: string;
      category: 'Campus' | 'Junior Secondary' | 'Senior Secondary' | 'STEM & Labs';
      imageData: string;
      mimeType: string;
      previewUrl: string;
    }>
  >([]);
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [galleryCategoryFilter, setGalleryCategoryFilter] = useState('All');
  const [editingGalleryId, setEditingGalleryId] = useState<number | null>(null);
  const [editGalleryForm, setEditGalleryForm] = useState({
    title: '',
    caption: '',
    category: 'Campus',
  });

  // Document PDF state
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [docForm, setDocForm] = useState({
    title: '',
    description: '',
    category: 'School calendar',
    contentSummary: '',
    publishedAt: new Date().toISOString().slice(0, 10),
    isPublished: true,
    pdfData: '',
    pdfMimeType: '',
    pdfFilename: '',
  });

  // Notification state
  const [notifForm, setNotifForm] = useState({
    recipientRole: 'all',
    targetClassIds: [] as number[],
    title: '',
    message: '',
  });

  async function handleAnnouncementImagePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await readFileAsAttachment(file, 2.5 * 1024 * 1024);
      setAnnForm((prev) => ({
        ...prev,
        imageData: payload.data,
        imageMimeType: payload.mimeType,
        imagePreviewUrl: `data:${payload.mimeType};base64,${payload.data}`,
        removeImage: false,
      }));
    } catch (err) {
      onError(err);
    }
  }

  async function handleSaveAnnouncement(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-announcement', async () => {
      try {
        const bodyPayload: Record<string, unknown> = {
          title: annForm.title,
          summary: annForm.summary,
          body: annForm.body,
          category: annForm.category,
          audience: annForm.audience,
          targetClassIds: annForm.targetClassIds,
          priority: annForm.priority,
          startDate: annForm.startDate || null,
          expiresAt: annForm.expiresAt || null,
          isBanner: annForm.isBanner,
          isPublished: annForm.isPublished,
        };
        if (annForm.imageData) {
          bodyPayload.imageData = annForm.imageData;
          bodyPayload.imageMimeType = annForm.imageMimeType;
        } else if (annForm.removeImage) {
          bodyPayload.removeImage = true;
        }

        if (editingAnnId) {
          await apiFetch(`/api/principal/announcements/${editingAnnId}`, {
            method: 'PUT',
            body: JSON.stringify(bodyPayload),
          });
          onSuccess('Announcement updated.');
        } else {
          await apiFetch('/api/principal/announcements', {
            method: 'POST',
            body: JSON.stringify(bodyPayload),
          });
          onSuccess('Announcement saved.');
        }
        setEditingAnnId(null);
        setAnnForm({
          title: '',
          summary: '',
          body: '',
          category: 'General',
          audience: 'all',
          targetClassIds: [],
          priority: 'normal',
          startDate: '',
          expiresAt: '',
          isBanner: false,
          isPublished: true,
          imageData: '',
          imageMimeType: '',
          imagePreviewUrl: '',
          removeImage: false,
        });
        await onRefreshAll();
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleStageGalleryFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    if (stagedPhotos.length + files.length > 12) {
      onError(new Error('You can stage up to 12 photos per batch upload.'));
      return;
    }
    try {
      const items = await Promise.all(
        files.map(async (file, idx) => {
          const payload = await readFileAsAttachment(file, 2.5 * 1024 * 1024);
          const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
          return {
            tempId: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            title: cleanName.slice(0, 80) || 'Campus Photo',
            caption: `${cleanName || 'Campus highlight'} at D'Light College, Soyoye.`,
            category: 'Campus' as const,
            imageData: payload.data,
            mimeType: payload.mimeType,
            previewUrl: `data:${payload.mimeType};base64,${payload.data}`,
          };
        })
      );
      setStagedPhotos((prev) => [...prev, ...items]);
      e.target.value = '';
    } catch (err) {
      onError(err);
    }
  }

  async function handleBatchGalleryUpload(e: FormEvent) {
    e.preventDefault();
    if (stagedPhotos.length === 0) return;
    await runWithLock('batch-gallery-upload', async () => {
      setUploadingGallery(true);
      try {
        const res = await apiFetch<{ createdCount: number }>('/api/principal/gallery/batch', {
          method: 'POST',
          body: JSON.stringify({
            items: stagedPhotos.map((p, idx) => ({
              title: p.title,
              caption: p.caption,
              category: p.category,
              imageData: p.imageData,
              mimeType: p.mimeType,
              displayOrder: idx,
              isPublished: true,
            })),
          }),
        });
        setStagedPhotos([]);
        onSuccess(`Uploaded ${res.createdCount} photo(s) to the school gallery.`);
        await onRefreshAll();
      } catch (err) {
        onError(err);
      } finally {
        setUploadingGallery(false);
      }
    });
  }

  async function handleDocumentPdfPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await readFileAsAttachment(file, 4 * 1024 * 1024);
      setDocForm((prev) => ({
        ...prev,
        pdfData: payload.data,
        pdfMimeType: payload.mimeType || 'application/pdf',
        pdfFilename: payload.name,
      }));
    } catch (err) {
      onError(err);
    }
  }

  async function handleSaveDocument(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-document', async () => {
      try {
        const payload: Record<string, unknown> = {
          title: docForm.title,
          description: docForm.description,
          category: docForm.category,
          contentSummary: docForm.contentSummary || docForm.description,
          publishedAt: docForm.publishedAt,
          isPublished: docForm.isPublished,
        };
        if (docForm.pdfData) {
          payload.pdfData = docForm.pdfData;
          payload.pdfMimeType = docForm.pdfMimeType;
          payload.pdfFilename = docForm.pdfFilename;
        }

        if (editingDocId) {
          await apiFetch(`/api/principal/documents/${editingDocId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          onSuccess('School document updated.');
        } else {
          await apiFetch('/api/principal/documents', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          onSuccess('School document uploaded and published.');
        }
        setEditingDocId(null);
        setDocForm({
          title: '',
          description: '',
          category: 'School calendar',
          contentSummary: '',
          publishedAt: new Date().toISOString().slice(0, 10),
          isPublished: true,
          pdfData: '',
          pdfMimeType: '',
          pdfFilename: '',
        });
        await onRefreshAll();
      } catch (err) {
        onError(err);
      }
    });
  }

  const visibleGallery = useMemo(() => {
    const list = contentData.gallery ?? [];
    if (galleryCategoryFilter === 'All') return list;
    return list.filter((g) => g.category === galleryCategoryFilter);
  }, [contentData.gallery, galleryCategoryFilter]);

  return (
    <div className="space-y-6">
      {/* ROW 1: ANNOUNCEMENTS + GALLERY */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* ANNOUNCEMENTS */}
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
              {editingAnnId ? 'Edit Announcement' : 'Create & Schedule Announcement'}
            </h2>
            {editingAnnId && (
              <button
                type="button"
                onClick={() => {
                  setEditingAnnId(null);
                  setAnnForm({
                    title: '',
                    summary: '',
                    body: '',
                    category: 'General',
                    audience: 'all',
                    targetClassIds: [],
                    priority: 'normal',
                    startDate: '',
                    expiresAt: '',
                    isBanner: false,
                    isPublished: true,
                    imageData: '',
                    imageMimeType: '',
                    imagePreviewUrl: '',
                    removeImage: false,
                  });
                }}
                className="text-xs text-[#64748B] underline"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <form onSubmit={handleSaveAnnouncement} className="space-y-3">
            <input
              required
              placeholder="Announcement Title"
              value={annForm.title}
              onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <div className="grid grid-cols-3 gap-2.5">
              <select
                value={annForm.audience}
                onChange={(e) => setAnnForm({ ...annForm, audience: e.target.value })}
                className="px-2.5 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">Public &amp; Portals</option>
                <option value="public">Public Website Only</option>
                <option value="teachers">Teachers Only</option>
                <option value="students">Students Only</option>
              </select>
              <select
                value={annForm.priority}
                onChange={(e) =>
                  setAnnForm({
                    ...annForm,
                    priority: e.target.value as 'normal' | 'high' | 'urgent',
                  })
                }
                className="px-2.5 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="normal">Priority: Normal</option>
                <option value="high">Priority: High</option>
                <option value="urgent">Priority: Urgent</option>
              </select>
              <input
                placeholder="Category"
                value={annForm.category}
                onChange={(e) => setAnnForm({ ...annForm, category: e.target.value })}
                className="px-2.5 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  Start Date (optional)
                </label>
                <input
                  type="date"
                  value={annForm.startDate}
                  onChange={(e) => setAnnForm({ ...annForm, startDate: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  Expiration Date (auto-hides after)
                </label>
                <input
                  type="date"
                  value={annForm.expiresAt}
                  onChange={(e) => setAnnForm({ ...annForm, expiresAt: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>

            {(annForm.audience === 'students' || annForm.audience === 'all') && (
              <div className="p-2.5 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-1.5">
                <p className="text-[11px] font-semibold text-[#475569]">
                  Target Specific Classes (leave unchecked for whole school)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-24 overflow-y-auto text-[11px]">
                  {classes.map((cls) => (
                    <label key={cls.id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={annForm.targetClassIds.includes(cls.id)}
                        onChange={(e) =>
                          setAnnForm((prev) => ({
                            ...prev,
                            targetClassIds: e.target.checked
                              ? [...prev.targetClassIds, cls.id]
                              : prev.targetClassIds.filter((id) => id !== cls.id),
                          }))
                        }
                      />
                      <span>{formatClassLabel(cls.name, cls.arm)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <input
              required
              placeholder="Short Summary"
              value={annForm.summary}
              onChange={(e) => setAnnForm({ ...annForm, summary: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <textarea
              required
              rows={3}
              placeholder="Full announcement body..."
              value={annForm.body}
              onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />

            <div className="p-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#0F213E]">
                  Optional Announcement Photo (JPEG/PNG/WebP, max 2.5 MB)
                </label>
                {annForm.imagePreviewUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setAnnForm((prev) => ({
                        ...prev,
                        imageData: '',
                        imageMimeType: '',
                        imagePreviewUrl: '',
                        removeImage: true,
                      }))
                    }
                    className="text-[11px] text-[#991B1B] underline"
                  >
                    Remove Image
                  </button>
                )}
              </div>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleAnnouncementImagePick}
                className="block w-full text-xs text-[#475569]"
              />
              {annForm.imagePreviewUrl && (
                <img
                  src={annForm.imagePreviewUrl}
                  alt="Announcement preview"
                  className="h-24 w-40 object-cover rounded-sm border border-[#E4DFD5]"
                />
              )}
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={annForm.isBanner}
                  onChange={(e) => setAnnForm({ ...annForm, isBanner: e.target.checked })}
                />
                <span>Display as popup / top banner notice</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={annForm.isPublished}
                  onChange={(e) => setAnnForm({ ...annForm, isPublished: e.target.checked })}
                />
                <span>Publish immediately</span>
              </label>
            </div>

            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isBusy('save-announcement')}
              loadingLabel="Saving Announcement..."
            >
              {editingAnnId ? 'Save Announcement Changes' : 'Publish Announcement'}
            </ActionButton>
          </form>

          {/* Existing announcements */}
          <div className="space-y-2.5 pt-4 border-t border-[#E4DFD5] max-h-80 overflow-y-auto">
            {contentData.announcements.map((ann) => {
              const badge = getAnnouncementScheduleBadge(ann);
              return (
                <div
                  key={ann.id}
                  className="border border-[#EFEAE0] rounded-md p-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[#0F213E]">{ann.title}</span>
                      <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded-sm ${badge.style}`}>
                        {badge.label}
                      </span>
                      {ann.priority && ann.priority !== 'normal' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-[#0F213E] text-[#FAF7F0] rounded-sm">
                          {ann.priority}
                        </span>
                      )}
                      {ann.isBanner && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold border border-[#B58D3D] text-[#8A651D] rounded-sm">
                          Banner
                        </span>
                      )}
                    </div>
                    <p className="text-[#64748B]">
                      Audience: {ann.audience}
                      {ann.startDate ? ` · From ${ann.startDate}` : ''}
                      {ann.expiresAt ? ` · Expires ${ann.expiresAt}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAnnId(ann.id);
                        setAnnForm({
                          title: ann.title,
                          summary: ann.summary,
                          body: ann.body,
                          category: ann.category || 'General',
                          audience: ann.audience || 'all',
                          targetClassIds: Array.isArray(ann.targetClassIds) ? ann.targetClassIds : [],
                          priority: (ann.priority as 'normal' | 'high' | 'urgent') || 'normal',
                          startDate: ann.startDate || '',
                          expiresAt: ann.expiresAt || '',
                          isBanner: Boolean(ann.isBanner),
                          isPublished: ann.isPublished !== false,
                          imageData: '',
                          imageMimeType: '',
                          imagePreviewUrl: ann.imageUrl || '',
                          removeImage: false,
                        });
                      }}
                      className="text-[#0F213E] underline"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={isBusy(`toggle-ann-${ann.id}`)}
                      onClick={() =>
                        void runWithLock(`toggle-ann-${ann.id}`, async () => {
                          try {
                            await apiFetch(`/api/principal/announcements/${ann.id}`, {
                              method: 'PUT',
                              body: JSON.stringify({ isPublished: !ann.isPublished }),
                            });
                            onSuccess(
                              ann.isPublished ? 'Announcement unpublished.' : 'Announcement published.'
                            );
                            await onRefreshAll();
                          } catch (err) {
                            onError(err);
                          }
                        })
                      }
                      className="text-[#8A651D] underline disabled:opacity-50"
                    >
                      {ann.isPublished ? 'Unpublish' : 'Publish'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy(`del-ann-${ann.id}`)}
                      onClick={() =>
                        setConfirmDialog({
                          lockKey: `del-ann-${ann.id}`,
                          title: 'Delete Announcement',
                          message: `Delete announcement "${ann.title}"? This removes it permanently from the school site and portals.`,
                          confirmLabel: 'Delete Announcement',
                          loadingLabel: 'Deleting...',
                          danger: true,
                          onConfirm: async () => {
                            await runWithLock(`del-ann-${ann.id}`, async () => {
                              try {
                                await apiFetch(`/api/principal/announcements/${ann.id}`, {
                                  method: 'DELETE',
                                });
                                onSuccess('Announcement deleted.');
                                setConfirmDialog(null);
                                await onRefreshAll();
                              } catch (err) {
                                onError(err);
                              }
                            });
                          },
                        })
                      }
                      className="text-[#991B1B] underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* GALLERY MULTI-IMAGE UPLOAD & MANAGEMENT */}
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#8A651D]" />
              <span>Campus Photo Gallery</span>
            </h2>
            <select
              value={galleryCategoryFilter}
              onChange={(e) => setGalleryCategoryFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            >
              <option value="All">All Categories</option>
              <option value="Campus">Campus</option>
              <option value="Junior Secondary">Junior Secondary</option>
              <option value="Senior Secondary">Senior Secondary</option>
              <option value="STEM & Labs">STEM &amp; Labs</option>
            </select>
          </div>

          <form onSubmit={handleBatchGalleryUpload} className="space-y-3 p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md">
            <div>
              <label className="block text-xs font-semibold text-[#0F213E] mb-1">
                Upload Single or Multiple Photographs (up to 12 per batch, 2.5 MB each)
              </label>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                onChange={handleStageGalleryFiles}
                className="block w-full text-xs text-[#475569]"
              />
            </div>

            {stagedPhotos.length > 0 && (
              <div className="space-y-3 pt-2">
                {stagedPhotos.map((item, idx) => (
                  <div
                    key={item.tempId}
                    className="bg-white border border-[#E4DFD5] rounded-md p-2.5 flex gap-3 items-start"
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.title}
                      className="w-16 h-16 object-cover rounded-sm shrink-0"
                    />
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <input
                        required
                        value={item.title}
                        onChange={(e) =>
                          setStagedPhotos((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, title: e.target.value } : p))
                          )
                        }
                        placeholder="Photo title"
                        className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                      />
                      <select
                        value={item.category}
                        onChange={(e) =>
                          setStagedPhotos((prev) =>
                            prev.map((p, i) =>
                              i === idx
                                ? { ...p, category: e.target.value as typeof item.category }
                                : p
                            )
                          )
                        }
                        className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                      >
                        <option value="Campus">Campus</option>
                        <option value="Junior Secondary">Junior Secondary</option>
                        <option value="Senior Secondary">Senior Secondary</option>
                        <option value="STEM & Labs">STEM &amp; Labs</option>
                      </select>
                      <input
                        required
                        value={item.caption}
                        onChange={(e) =>
                          setStagedPhotos((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, caption: e.target.value } : p))
                          )
                        }
                        placeholder="Caption"
                        className="sm:col-span-2 px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setStagedPhotos((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-xs text-[#991B1B]"
                      title="Remove from batch"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={uploadingGallery || isBusy('batch-gallery-upload')}
                  loadingLabel="Uploading photos..."
                >
                  {`Save ${stagedPhotos.length} Photo(s) to Gallery`}
                </ActionButton>
              </div>
            )}
          </form>

          {/* Existing Gallery Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-96 overflow-y-auto pt-1">
            {visibleGallery.map((item) => (
              <div
                key={item.id}
                className="border border-[#EFEAE0] rounded-md p-2.5 space-y-2 text-xs"
              >
                <div className="relative">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    className={`w-full h-28 object-cover rounded-sm ${
                      item.isPublished === false ? 'opacity-50 grayscale' : ''
                    }`}
                  />
                  {item.isPublished === false && (
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-semibold bg-[#0F213E] text-white rounded-sm">
                      Hidden
                    </span>
                  )}
                </div>

                {editingGalleryId === item.id ? (
                  <div className="space-y-1.5">
                    <input
                      value={editGalleryForm.title}
                      onChange={(e) =>
                        setEditGalleryForm({ ...editGalleryForm, title: e.target.value })
                      }
                      className="w-full px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                    />
                      <select
                        value={editGalleryForm.category}
                        onChange={(e) =>
                          setEditGalleryForm({ ...editGalleryForm, category: e.target.value })
                        }
                        className="w-full px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                      >
                        <option value="Campus">Campus</option>
                        <option value="Junior Secondary">Junior Secondary</option>
                        <option value="Senior Secondary">Senior Secondary</option>
                        <option value="STEM & Labs">STEM &amp; Labs</option>
                      </select>
                      <input
                        value={editGalleryForm.caption}
                        onChange={(e) =>
                          setEditGalleryForm({ ...editGalleryForm, caption: e.target.value })
                        }
                        className="w-full px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                      />
                      <div className="flex gap-2">
                        <ActionButton
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={isBusy(`edit-gallery-${item.id}`)}
                          loadingLabel="Saving..."
                          onClick={() =>
                            void runWithLock(`edit-gallery-${item.id}`, async () => {
                              try {
                                await apiFetch(`/api/principal/gallery/${item.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify(editGalleryForm),
                                });
                                setEditingGalleryId(null);
                                onSuccess('Gallery photo updated.');
                                await onRefreshAll();
                              } catch (err) {
                                onError(err);
                              }
                            })
                          }
                        >
                          Save
                        </ActionButton>
                        <button
                          type="button"
                          onClick={() => setEditingGalleryId(null)}
                          className="px-2 py-1 border border-[#CBD5E1] rounded-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div>
                        <p className="font-semibold text-[#0F213E] truncate">{item.title}</p>
                        <p className="text-[11px] text-[#64748B] truncate">{item.category}</p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EFEAE0]">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGalleryId(item.id);
                              setEditGalleryForm({
                                title: item.title,
                                caption: item.caption || '',
                                category: item.category || 'Campus',
                              });
                            }}
                            className="text-[#0F213E] underline inline-flex items-center gap-0.5"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy(`toggle-gallery-${item.id}`)}
                            onClick={() =>
                              void runWithLock(`toggle-gallery-${item.id}`, async () => {
                                try {
                                  await apiFetch(`/api/principal/gallery/${item.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ isPublished: !item.isPublished }),
                                  });
                                  onSuccess(
                                    item.isPublished
                                      ? 'Hidden gallery photo from public site.'
                                      : 'Published gallery photo.'
                                  );
                                  await onRefreshAll();
                                } catch (err) {
                                  onError(err);
                                }
                              })
                            }
                            className="text-[#8A651D] underline inline-flex items-center gap-0.5 disabled:opacity-50"
                          >
                            {item.isPublished === false ? (
                              <>
                                <Eye className="w-3 h-3" />
                                <span>Publish</span>
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3 h-3" />
                                <span>Unpublish</span>
                              </>
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy(`del-gallery-${item.id}`)}
                          onClick={() =>
                            setConfirmDialog({
                              lockKey: `del-gallery-${item.id}`,
                              title: 'Remove Gallery Photo',
                              message: `Remove "${item.title}" from the campus gallery?`,
                              confirmLabel: 'Remove Photo',
                              loadingLabel: 'Removing...',
                              danger: true,
                              onConfirm: async () => {
                                await runWithLock(`del-gallery-${item.id}`, async () => {
                                  try {
                                    await apiFetch(`/api/principal/gallery/${item.id}`, {
                                      method: 'DELETE',
                                    });
                                    onSuccess('Gallery photo removed.');
                                    setConfirmDialog(null);
                                    await onRefreshAll();
                                  } catch (err) {
                                    onError(err);
                                  }
                                });
                              },
                            })
                          }
                          className="text-[#991B1B] underline disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ROW 2: SCHOOL PDF DOCUMENTS (STRICT RBAC) + DIRECT MULTI-CLASS NOTIFICATIONS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#8A651D]" />
              <span>School Documents (PDF Upload &amp; Role Access)</span>
            </h2>
            {editingDocId && (
              <button
                type="button"
                onClick={() => {
                  setEditingDocId(null);
                  setDocForm({
                    title: '',
                    description: '',
                    category: 'School calendar',
                    contentSummary: '',
                    publishedAt: new Date().toISOString().slice(0, 10),
                    isPublished: true,
                    pdfData: '',
                    pdfMimeType: '',
                    pdfFilename: '',
                  });
                }}
                className="text-xs text-[#64748B] underline"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <form onSubmit={handleSaveDocument} className="space-y-3">
            <input
              required
              placeholder="Document Title"
              value={docForm.title}
              onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  Category (Sets Role Access)
                </label>
                <select
                  value={docForm.category}
                  onChange={(e) => setDocForm({ ...docForm, category: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  {DOCUMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  Publication Date
                </label>
                <input
                  type="date"
                  value={docForm.publishedAt}
                  onChange={(e) => setDocForm({ ...docForm, publishedAt: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>

            <p className="text-xs bg-[#FAF7F0] border border-[#E4DFD5] rounded-md px-3 py-2 text-[#0F213E]">
              Access Rule: <strong>{getAudienceHintForCategory(docForm.category)}</strong>
            </p>

            <input
              required
              placeholder="Short Description"
              value={docForm.description}
              onChange={(e) => setDocForm({ ...docForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <textarea
              rows={2}
              placeholder="Summary notes (optional if PDF attached)"
              value={docForm.contentSummary}
              onChange={(e) => setDocForm({ ...docForm, contentSummary: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />

            <div className="p-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-1.5">
              <label className="block text-xs font-medium text-[#0F213E]">
                {editingDocId ? 'Replace PDF Document (optional, max 4 MB)' : 'Upload PDF Document (max 4 MB)'}
              </label>
              <input
                type="file"
                accept="application/pdf"
                onChange={handleDocumentPdfPick}
                className="block w-full text-xs text-[#475569]"
              />
              {docForm.pdfFilename && (
                <p className="text-[11px] font-semibold text-[#065F46]">
                  Attached PDF: {docForm.pdfFilename}
                </p>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={docForm.isPublished}
                onChange={(e) => setDocForm({ ...docForm, isPublished: e.target.checked })}
              />
              <span>Publish document to authorized portal(s)</span>
            </label>

            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isBusy('save-document')}
              loadingLabel="Uploading Document..."
            >
              {editingDocId ? 'Update Document' : 'Upload & Publish Document'}
            </ActionButton>
          </form>

          {/* Existing documents list */}
          <div className="space-y-2.5 pt-4 border-t border-[#E4DFD5] max-h-72 overflow-y-auto">
            {contentData.documents.map((doc) => (
              <div
                key={doc.id}
                className="border border-[#EFEAE0] rounded-md p-3 flex items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-semibold text-[#0F213E]">{doc.title}</p>
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#FAF7F0] border border-[#E4DFD5] rounded-sm text-[#8A651D]">
                      {doc.category}
                    </span>
                    {doc.isPublished === false && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#F1F5F9] text-[#475569] rounded-sm">
                        Unpublished
                      </span>
                    )}
                  </div>
                  <p className="text-[#64748B]">
                    Access: {doc.audience === 'students' ? 'Students Only' : doc.audience === 'teachers' ? 'Teachers Only' : 'Students & Teachers'} ·{' '}
                    {doc.fileSizeLabel} · Published {doc.publishedAt || '—'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await downloadAuthenticatedFile(
                          `/api/portal/documents/${doc.id}/download`,
                          token,
                          doc.pdfFilename || `${doc.slug}.pdf`
                        );
                      } catch (err) {
                        onError(err);
                      }
                    }}
                    className="text-[#0F213E] underline inline-flex items-center gap-0.5"
                  >
                    <Download className="w-3 h-3" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDocId(doc.id);
                      setDocForm({
                        title: doc.title,
                        description: doc.description,
                        category: doc.category,
                        contentSummary: doc.contentSummary || '',
                        publishedAt: doc.publishedAt || new Date().toISOString().slice(0, 10),
                        isPublished: doc.isPublished !== false,
                        pdfData: '',
                        pdfMimeType: '',
                        pdfFilename: doc.pdfFilename || '',
                      });
                    }}
                    className="text-[#0F213E] underline"
                  >
                    Edit / Replace
                  </button>
                  <button
                    type="button"
                    disabled={isBusy(`toggle-doc-${doc.id}`)}
                    onClick={() =>
                      void runWithLock(`toggle-doc-${doc.id}`, async () => {
                        try {
                          await apiFetch(`/api/principal/documents/${doc.id}`, {
                            method: 'PUT',
                            body: JSON.stringify({ isPublished: !doc.isPublished }),
                          });
                          onSuccess(doc.isPublished ? 'Document unpublished.' : 'Document published.');
                          await onRefreshAll();
                        } catch (err) {
                          onError(err);
                        }
                      })
                    }
                    className="text-[#8A651D] underline disabled:opacity-50"
                  >
                    {doc.isPublished ? 'Unpublish' : 'Publish'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy(`del-doc-${doc.id}`)}
                    onClick={() =>
                      setConfirmDialog({
                        lockKey: `del-doc-${doc.id}`,
                        title: 'Delete School Document',
                        message: `Delete document "${doc.title}"? Authorized portal users will no longer be able to view or download it.`,
                        confirmLabel: 'Delete Document',
                        loadingLabel: 'Deleting...',
                        danger: true,
                        onConfirm: async () => {
                          await runWithLock(`del-doc-${doc.id}`, async () => {
                            try {
                              await apiFetch(`/api/principal/documents/${doc.id}`, {
                                method: 'DELETE',
                              });
                              onSuccess('Document deleted.');
                              setConfirmDialog(null);
                              await onRefreshAll();
                            } catch (err) {
                              onError(err);
                            }
                          });
                        },
                      })
                    }
                    className="text-[#991B1B] underline disabled:opacity-50"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* DIRECT NOTIFICATIONS */}
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#8A651D]" />
            <span>Send Targeted Portal Notification</span>
          </h2>
          <p className="text-xs text-[#64748B]">
            Deliver instant alerts directly to portal notification bells for teachers, whole school, or specific classes.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await runWithLock('send-notification', async () => {
                try {
                  await apiFetch('/api/principal/notifications', {
                    method: 'POST',
                    body: JSON.stringify(notifForm),
                  });
                  setNotifForm({
                    recipientRole: 'all',
                    targetClassIds: [],
                    title: '',
                    message: '',
                  });
                  onSuccess('Notification dispatched.');
                  await onRefreshAll();
                } catch (err) {
                  onError(err);
                }
              });
            }}
            className="space-y-3"
          >
            <select
              value={notifForm.recipientRole}
              onChange={(e) => setNotifForm({ ...notifForm, recipientRole: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            >
              <option value="all">All Teachers &amp; Students (School-wide)</option>
              <option value="teachers">All Teachers</option>
              <option value="students">Students (All or Selected Classes)</option>
            </select>

            {notifForm.recipientRole === 'students' && (
              <div className="p-2.5 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-1.5">
                <p className="text-[11px] font-semibold text-[#475569]">
                  Select Class(es) (leave unchecked for all students)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-28 overflow-y-auto text-[11px]">
                  {classes.map((cls) => (
                    <label key={cls.id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={notifForm.targetClassIds.includes(cls.id)}
                        onChange={(e) =>
                          setNotifForm((prev) => ({
                            ...prev,
                            targetClassIds: e.target.checked
                              ? [...prev.targetClassIds, cls.id]
                              : prev.targetClassIds.filter((id) => id !== cls.id),
                          }))
                        }
                      />
                      <span>{formatClassLabel(cls.name, cls.arm)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <input
              required
              placeholder="Notification Title"
              value={notifForm.title}
              onChange={(e) => setNotifForm({ ...notifForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <textarea
              required
              rows={4}
              placeholder="Notification message..."
              value={notifForm.message}
              onChange={(e) => setNotifForm({ ...notifForm, message: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            />
            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isBusy('send-notification')}
              loadingLabel="Sending Notification..."
              icon={<Plus className="w-4 h-4" />}
            >
              Send Notification
            </ActionButton>
          </form>
        </div>
      </div>

      {confirmDialog && (
        <ConfirmModal
          isOpen
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          loadingLabel={confirmDialog.loadingLabel}
          danger={confirmDialog.danger}
          loading={isBusy(confirmDialog.lockKey)}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={confirmDialog.onConfirm}
        />
      )}
    </div>
  );
}

// ============================================================================
// 3. PRINCIPAL SCHOOL SETTINGS, LOGO & PUBLIC PAGE IMAGES PANEL
// ============================================================================

export function PrincipalSettingsMediaPanel({
  apiFetch,
  schoolSettingsForm,
  setSchoolSettingsForm,
  logoUrl,
  onSuccess,
  onError,
  onRefreshAll,
}: {
  apiFetch: ApiFetchFn;
  schoolSettingsForm: {
    schoolName: string;
    motto: string;
    address: string;
    city: string;
    phone: string;
    secondaryPhone: string;
    admissionsEmail: string;
    generalEmail: string;
    principalName: string;
    directorName: string;
    welcomeHeading: string;
    welcomeMessage: string;
  };
  setSchoolSettingsForm: (next: any) => void;
  logoUrl: string | null | undefined;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onRefreshAll: () => Promise<void>;
}) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [confirmDialog, setConfirmDialog] = useState<{
    lockKey: string;
    title: string;
    message: string;
    confirmLabel: string;
    loadingLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [slots, setSlots] = useState<
    Array<{
      slotKey: string;
      pageName: string;
      label: string;
      altText: string;
      hasCustomImage: boolean;
      imageUrl: string | null;
    }>
  >([]);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);

  const loadSlots = useCallback(async () => {
    try {
      const res = await apiFetch<{ slots: any[] }>('/api/principal/page-images');
      setSlots(res.slots || []);
    } catch (err) {
      onError(err);
    }
  }, [apiFetch, onError]);

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  async function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await runWithLock('upload-logo', async () => {
      setLogoBusy(true);
      try {
        const payload = await readFileAsAttachment(file, 2 * 1024 * 1024);
        await apiFetch('/api/principal/school-logo', {
          method: 'POST',
          body: JSON.stringify({ imageData: payload.data, mimeType: payload.mimeType }),
        });
        onSuccess('Updated official school logo across header and public pages.');
        await onRefreshAll();
      } catch (err) {
        onError(err);
      } finally {
        setLogoBusy(false);
        e.target.value = '';
      }
    });
  }

  async function handleSlotImageUpload(slotKey: string, altText: string, file?: File) {
    if (!file) return;
    await runWithLock(`upload-slot-${slotKey}`, async () => {
      setUploadingSlot(slotKey);
      try {
        const payload = await readFileAsAttachment(file, 2.5 * 1024 * 1024);
        await apiFetch('/api/principal/page-images', {
          method: 'POST',
          body: JSON.stringify({
            slotKey,
            altText,
            imageData: payload.data,
            mimeType: payload.mimeType,
          }),
        });
        onSuccess(`Updated public website image (${slotKey}).`);
        await Promise.all([loadSlots(), onRefreshAll()]);
      } catch (err) {
        onError(err);
      } finally {
        setUploadingSlot(null);
      }
    });
  }

  const groupedSlots = useMemo(() => {
    const groups: Record<string, typeof slots> = {};
    for (const slot of slots) {
      if (!groups[slot.pageName]) groups[slot.pageName] = [];
      groups[slot.pageName].push(slot);
    }
    return groups;
  }, [slots]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* School Logo Manager */}
        <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
          <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
            School Crest &amp; Logo
          </h2>
          <p className="text-xs text-[#64748B]">
            Upload an official school logo stored securely. Leave unset to display the default gold-navy D&apos;Light College crest.
          </p>
          <div className="p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md flex items-center gap-4">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Current school logo"
                className="w-16 h-16 object-contain rounded-sm bg-white border border-[#E4DFD5] p-1"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-[#0F213E] border-2 border-[#B58D3D] text-[#D6B46B] font-serif font-bold flex items-center justify-center text-sm">
                DLC
              </div>
            )}
            <div className="text-xs space-y-1">
              <p className="font-semibold text-[#0F213E]">
                {logoUrl ? 'Custom Uploaded Logo Active' : 'Default Gold-Navy Crest Active'}
              </p>
              {logoUrl && (
                <button
                  type="button"
                  disabled={logoBusy || isBusy('reset-logo')}
                  onClick={() =>
                    setConfirmDialog({
                      lockKey: 'reset-logo',
                      title: 'Reset School Logo',
                      message: 'Revert the custom school logo back to the default gold-navy D\'Light College crest?',
                      confirmLabel: 'Reset Crest',
                      loadingLabel: 'Resetting...',
                      danger: true,
                      onConfirm: async () => {
                        await runWithLock('reset-logo', async () => {
                          setLogoBusy(true);
                          try {
                            await apiFetch('/api/principal/school-logo', { method: 'DELETE' });
                            onSuccess('Reverted to default school crest.');
                            setConfirmDialog(null);
                            await onRefreshAll();
                          } catch (err) {
                            onError(err);
                          } finally {
                            setLogoBusy(false);
                          }
                        });
                      },
                    })
                  }
                  className="text-[#991B1B] underline inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset to Default Crest</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#475569] mb-1">
              Upload New Logo (PNG, JPEG, or WebP, max 2 MB)
            </label>
            <input
              type="file"
              disabled={logoBusy}
              accept="image/jpeg,image/png,image/webp"
              onChange={handleLogoUpload}
              className="block w-full text-xs text-[#475569]"
            />
          </div>
        </div>

        {/* School Information & Leadership Form */}
        <div className="lg:col-span-2 bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
          <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
            School Information &amp; Leadership Settings
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await runWithLock('save-school-info', async () => {
                try {
                  await apiFetch('/api/principal/school-info', {
                    method: 'PUT',
                    body: JSON.stringify(schoolSettingsForm),
                  });
                  onSuccess('School settings saved and reflected on the public website.');
                  await onRefreshAll();
                } catch (err) {
                  onError(err);
                }
              });
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">School Name</label>
              <input
                value={schoolSettingsForm.schoolName}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, schoolName: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Motto</label>
              <input
                value={schoolSettingsForm.motto}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, motto: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Principal</label>
              <input
                value={schoolSettingsForm.principalName}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, principalName: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Director</label>
              <input
                value={schoolSettingsForm.directorName}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, directorName: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Campus Address</label>
              <input
                value={schoolSettingsForm.address}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, address: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">State / Country</label>
              <input
                value={schoolSettingsForm.city}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, city: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Primary Phone</label>
              <input
                value={schoolSettingsForm.phone}
                onChange={(e) =>
                  setSchoolSettingsForm({ ...schoolSettingsForm, phone: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">
                Admissions Email
              </label>
              <input
                value={schoolSettingsForm.admissionsEmail}
                onChange={(e) =>
                  setSchoolSettingsForm({
                    ...schoolSettingsForm,
                    admissionsEmail: e.target.value,
                  })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#475569] mb-1">
                Welcome Message
              </label>
              <textarea
                rows={3}
                value={schoolSettingsForm.welcomeMessage}
                onChange={(e) =>
                  setSchoolSettingsForm({
                    ...schoolSettingsForm,
                    welcomeMessage: e.target.value,
                  })
                }
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div className="sm:col-span-2">
              <ActionButton
                type="submit"
                variant="primary"
                size="md"
                loading={isBusy('save-school-info')}
                loadingLabel="Saving Settings..."
                icon={<Check className="w-4 h-4" />}
              >
                Save School Settings
              </ActionButton>
            </div>
          </form>
        </div>
      </div>

      {/* ALL PUBLIC PAGE IMAGES MANAGER */}
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-[#8A651D]" />
            <span>Public Website Page Images Manager</span>
          </h2>
          <p className="text-xs text-[#64748B] mt-1">
            Replace or reset photographs displayed on the Home, About, and Academics pages. Uploaded images are saved securely for immediate display.
          </p>
        </div>

        <div className="space-y-6">
          {Object.entries(groupedSlots).map(([pageName, pageSlots]) => (
            <div key={pageName} className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#8A651D] border-b border-[#EFEAE0] pb-1">
                {pageName} Page Slots
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {pageSlots.map((slot) => (
                  <div
                    key={slot.slotKey}
                    className="border border-[#E4DFD5] rounded-md p-3.5 bg-[#FAF7F0]/50 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#0F213E]">{slot.label}</p>
                        <p className="text-[11px] text-[#64748B]">Slot: {slot.slotKey}</p>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded-sm ${
                          slot.hasCustomImage
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#F1F5F9] text-[#475569]'
                        }`}
                      >
                        {slot.hasCustomImage ? 'Custom' : 'Default'}
                      </span>
                    </div>

                    {slot.imageUrl ? (
                      <img
                        src={slot.imageUrl}
                        alt={slot.altText}
                        className="w-full h-24 object-cover rounded-sm border border-[#E4DFD5]"
                      />
                    ) : (
                      <div className="w-full h-24 rounded-sm border border-dashed border-[#CBD5E1] flex items-center justify-center text-[11px] text-[#64748B]">
                        Using built-in campus photo
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <label className="px-2.5 py-1.5 bg-[#0F213E] text-[#FAF7F0] font-semibold rounded-sm cursor-pointer inline-flex items-center gap-1">
                        <Upload className="w-3 h-3" />
                        <span>{uploadingSlot === slot.slotKey ? 'Uploading...' : 'Replace'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={uploadingSlot === slot.slotKey}
                          onChange={(e) => {
                            void handleSlotImageUpload(
                              slot.slotKey,
                              slot.altText,
                              e.target.files?.[0]
                            );
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>

                      {slot.hasCustomImage && (
                        <button
                          type="button"
                          disabled={isBusy(`reset-slot-${slot.slotKey}`)}
                          onClick={() =>
                            setConfirmDialog({
                              lockKey: `reset-slot-${slot.slotKey}`,
                              title: 'Reset Page Image',
                              message: `Reset "${slot.label}" back to the built-in default campus photograph?`,
                              confirmLabel: 'Reset Image',
                              loadingLabel: 'Resetting...',
                              danger: true,
                              onConfirm: async () => {
                                await runWithLock(`reset-slot-${slot.slotKey}`, async () => {
                                  try {
                                    await apiFetch(`/api/principal/page-images/${slot.slotKey}`, {
                                      method: 'DELETE',
                                    });
                                    onSuccess(`Reset ${slot.label} to default image.`);
                                    setConfirmDialog(null);
                                    await Promise.all([loadSlots(), onRefreshAll()]);
                                  } catch (err) {
                                    onError(err);
                                  }
                                });
                              },
                            })
                          }
                          className="text-[#991B1B] underline inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {confirmDialog && (
        <ConfirmModal
          isOpen
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          loadingLabel={confirmDialog.loadingLabel}
          danger={confirmDialog.danger}
          loading={isBusy(confirmDialog.lockKey)}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={confirmDialog.onConfirm}
        />
      )}
    </div>
  );
}
