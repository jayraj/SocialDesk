import React from 'react';
import { Printer, X } from 'lucide-react';
import type { Order, Product, StoreProfile } from '../../types/socialdesk';
import { getCourierContact } from '../../utils/courierContacts';
import {
  deliveryZoneLabel,
  formatMoney,
  formatTimestamp,
  paymentMethodLabel,
} from '../../utils/formatters';
import { normalizeHex, resolveColorSwatchFromOption } from '../../utils/productColors';

interface PackingSlipModalProps {
  open: boolean;
  orders: Order[];
  products?: Product[];
  store: StoreProfile;
  onClose: () => void;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPrintableHtml(
  orders: Order[],
  store: StoreProfile,
  productColorsById: Map<string, string[]>
): string {
  const slipsHtml = orders
    .map((order, idx) => {
      const isCod = order.paymentMethod === 'cod';
      const collectAmount = isCod ? order.total : 0;
      const dispatchContact = getCourierContact(
        store,
        order.courierPartner || store.defaultCourier
      );

      const itemsRows = order.items
        .map((item) => {
          const swatch = item.variant
            ? resolveColorSwatchFromOption(item.variant, productColorsById.get(item.productId))
            : null;
          const safeHex = swatch ? normalizeHex(swatch.hex) : null;
          const dotHtml = safeHex
            ? `<span class="color-dot" style="background:${safeHex}"></span>`
            : '';
          const variantText = item.variant
            ? ` <span class="variant-inline">(${dotHtml}${escapeHtml(item.variant)})</span>`
            : '';
          const skuHtml = item.sku
            ? `<div class="sku">SKU: ${escapeHtml(item.sku)}</div>`
            : '';
          return `
            <tr>
              <td class="col-item">
                <div class="item-name">${escapeHtml(item.productName)}${variantText}</div>
                ${skuHtml}
              </td>
              <td class="col-qty num center">${escapeHtml(item.qty)}</td>
              <td class="col-rate num right">${escapeHtml(formatMoney(item.unitPrice, store.currency))}</td>
              <td class="col-amount num right bold">${escapeHtml(
                formatMoney(item.qty * item.unitPrice, store.currency)
              )}</td>
            </tr>
          `;
        })
        .join('');

      return `
        <article class="slip ${idx < orders.length - 1 ? 'page-break' : ''}">
          <header class="slip-header">
            <div class="header-left">
              <div class="store-name">${escapeHtml(store.storeName)}</div>
              ${store.shopLocation ? `<div class="meta-line">${escapeHtml(store.shopLocation)}</div>` : ''}
              ${
                store.panVatNumber
                  ? `<div class="meta-mono bold">PAN/VAT: ${escapeHtml(store.panVatNumber)}</div>`
                  : ''
              }
              ${
                dispatchContact
                  ? `<div class="meta-mono muted pre">Dispatch: ${escapeHtml(dispatchContact)}</div>`
                  : ''
              }
            </div>
            <div class="header-right">
              <div class="section-label">Packing Slip</div>
              <div class="order-num">${escapeHtml(order.orderNumber)}</div>
              <div class="meta-mono muted">${escapeHtml(formatTimestamp(order.createdAt))}</div>
            </div>
          </header>

          <section class="details-grid">
            <div class="details-col">
              <div class="section-label">Deliver To</div>
              <div class="buyer-name">${escapeHtml(order.customerName)}</div>
              ${
                order.customerPhone
                  ? `<div class="meta-mono bold">${escapeHtml(order.customerPhone)}</div>`
                  : ''
              }
              <div class="address">${escapeHtml(
                order.shippingAddress || 'Address to be confirmed'
              )}</div>
              ${
                order.deliveryZone
                  ? `<div class="zone-line">Zone: ${escapeHtml(
                      deliveryZoneLabel(order.deliveryZone)
                    )}</div>`
                  : ''
              }
            </div>

            <div class="details-col details-col-right">
              <div class="section-label">Payment / Collect</div>
              <div class="pay-badge ${isCod ? 'cod' : 'prepaid'}">
                ${
                  isCod
                    ? `COD: COLLECT ${escapeHtml(formatMoney(collectAmount, store.currency))}`
                    : `PREPAID (${escapeHtml(paymentMethodLabel(order.paymentMethod))})`
                }
              </div>
              <div class="courier-line">
                <span class="bold">Courier:</span> ${escapeHtml(
                  order.courierPartner || store.defaultCourier || 'Unassigned'
                )}
              </div>
              ${
                order.trackingNumber
                  ? `<div class="meta-mono bold">Tracking: ${escapeHtml(order.trackingNumber)}</div>`
                  : ''
              }
            </div>
          </section>

          <table class="items-table">
            <thead>
              <tr>
                <th class="col-item">Item</th>
                <th class="col-qty center">Qty</th>
                <th class="col-rate right">Rate</th>
                <th class="col-amount right">Amount</th>
              </tr>
            </thead>
            <tbody>${itemsRows}</tbody>
          </table>

          <section class="totals-section">
            <div class="totals-box">
              <div class="total-row">
                <span>Subtotal</span>
                <span class="num">${escapeHtml(formatMoney(order.subtotal, store.currency))}</span>
              </div>
              <div class="total-row">
                <span>Delivery Fee</span>
                <span class="num">${escapeHtml(formatMoney(order.shippingFee, store.currency))}</span>
              </div>
              <div class="total-row grand">
                <span>Total</span>
                <span class="num">${escapeHtml(formatMoney(order.total, store.currency))}</span>
              </div>
            </div>
          </section>

          <footer class="slip-footer">
            <span>Thank you for shopping with ${escapeHtml(store.storeName)}!</span>
            <span>Invoice / Packing Slip</span>
          </footer>
        </article>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Packing Slip - ${escapeHtml(store.storeName)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #ffffff;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 12px;
      line-height: 1.45;
    }
    .slip {
      width: 100%;
      border: 1.5px solid #0f172a;
      padding: 20px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .page-break {
      break-after: page;
      page-break-after: always;
    }
    .slip-header {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 20px;
      align-items: start;
      padding-bottom: 14px;
      margin-bottom: 14px;
      border-bottom: 1px solid #cbd5e1;
    }
    .header-left {
      min-width: 0;
    }
    .header-right {
      text-align: right;
      white-space: nowrap;
    }
    .store-name {
      font-size: 17px;
      font-weight: 700;
      line-height: 1.25;
      color: #0f172a;
    }
    .order-num {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 14px;
      font-weight: 700;
      margin-top: 2px;
    }
    .section-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      font-weight: 700;
      color: #64748b;
    }
    .meta-line {
      color: #475569;
      font-size: 11px;
      margin-top: 2px;
    }
    .meta-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      margin-top: 2px;
    }
    .muted {
      color: #475569;
    }
    .pre {
      white-space: pre-wrap;
    }
    .bold {
      font-weight: 700;
    }
    .details-grid {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 20px;
      align-items: start;
      padding-bottom: 14px;
      margin-bottom: 14px;
      border-bottom: 1px solid #cbd5e1;
    }
    .details-col {
      min-width: 0;
    }
    .details-col-right {
      text-align: right;
    }
    .buyer-name {
      font-size: 14px;
      font-weight: 700;
      margin-top: 3px;
      color: #0f172a;
    }
    .address {
      margin-top: 3px;
      color: #334155;
      font-size: 11.5px;
      line-height: 1.45;
      word-break: break-word;
    }
    .zone-line {
      margin-top: 3px;
      font-size: 10.5px;
      color: #475569;
      font-weight: 500;
    }
    .pay-badge {
      display: inline-block;
      margin-top: 4px;
      padding: 5px 10px;
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 700;
      font-size: 11px;
    }
    .pay-badge.cod {
      background: #fef2f2;
      border: 1px solid #dc2626;
      color: #b91c1c;
    }
    .pay-badge.prepaid {
      background: #ecfdf5;
      border: 1px solid #16a34a;
      color: #047857;
    }
    .courier-line {
      margin-top: 8px;
      font-size: 11px;
      color: #334155;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 11.5px;
    }
    .items-table th {
      text-align: left;
      padding: 7px 6px;
      border-bottom: 1.5px solid #cbd5e1;
      background: #f8fafc;
      color: #475569;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .items-table td {
      padding: 8px 6px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    .col-item {
      width: auto;
      word-break: break-word;
    }
    .col-qty {
      width: 54px;
    }
    .col-rate {
      width: 104px;
    }
    .col-amount {
      width: 108px;
    }
    .item-name {
      font-weight: 600;
      color: #0f172a;
    }
    .variant-inline {
      font-weight: 500;
      color: #334155;
      white-space: nowrap;
    }
    .color-dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      vertical-align: -1px;
      margin-right: 4px;
    }
    .sku {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      color: #64748b;
      margin-top: 2px;
    }
    .num {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .center {
      text-align: center !important;
    }
    .right {
      text-align: right !important;
    }
    .totals-section {
      display: flex;
      justify-content: flex-end;
      margin-top: 12px;
      padding-top: 8px;
    }
    .totals-box {
      width: 230px;
      font-size: 11.5px;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 3px 0;
      color: #334155;
    }
    .total-row.grand {
      margin-top: 5px;
      padding-top: 7px;
      border-top: 1.5px solid #0f172a;
      font-weight: 700;
      font-size: 13px;
      color: #0f172a;
    }
    .slip-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 14px;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      font-size: 10px;
      color: #64748b;
    }
  </style>
</head>
<body>${slipsHtml}</body>
</html>`;
}

export const PackingSlipModal: React.FC<PackingSlipModalProps> = ({
  open,
  orders,
  products = [],
  store,
  onClose,
}) => {
  if (!open || orders.length === 0) return null;

  const productColorsById = new Map<string, string[]>();
  for (const p of products) {
    if (p.colors && p.colors.length > 0) {
      productColorsById.set(p.id, p.colors);
    }
  }

  const handlePrint = () => {
    const html = buildPrintableHtml(orders, store, productColorsById);

    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);

    const cleanup = () => {
      window.setTimeout(() => {
        if (frame.parentNode) {
          frame.parentNode.removeChild(frame);
        }
      }, 1500);
    };

    const doc = frame.contentDocument || frame.contentWindow?.document;
    if (doc && frame.contentWindow) {
      doc.open();
      doc.write(html);
      doc.close();
      window.setTimeout(() => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          window.print();
        } finally {
          cleanup();
        }
      }, 80);
    } else {
      cleanup();
      window.print();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-label="Printable Packing Slips"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl print:max-w-none print:max-h-none print:border-0 print:rounded-none print:shadow-none">
        {/* Toolbar (hidden when printing) */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 print:hidden">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              Packing Slip{orders.length > 1 ? `s (${orders.length})` : ''}
            </h2>
            <p className="text-[11px] text-[#64748B]">
              {store.panVatNumber
                ? `PAN/VAT #${store.panVatNumber} included · Ready for thermal or A4 print.`
                : 'Tip: Add your PAN/VAT number in Settings → Shop Profile to show it on every slip.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print {orders.length > 1 ? 'All' : 'Slip'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close packing slip preview"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Slip Body */}
        <div className="printable-packing-slip p-4 sm:p-6 overflow-y-auto space-y-6 bg-[#F8FAFC] print:p-0 print:bg-white print:overflow-visible">
          {orders.map((order, idx) => {
            const isCod = order.paymentMethod === 'cod';
            const collectAmount = isCod ? order.total : 0;
            const dispatchContact = getCourierContact(
              store,
              order.courierPartner || store.defaultCourier
            );

            return (
              <article
                key={order.id}
                className={`bg-white border border-dashed border-[#94A3B8] rounded-xl p-5 space-y-4 text-xs text-[#0F172A] print:border-[#0F172A] print:rounded-none ${
                  idx < orders.length - 1 ? 'print:break-after-page' : ''
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#E2E8F0]">
                  <div className="space-y-0.5">
                    <div className="font-display text-base font-bold text-[#0F172A]">
                      {store.storeName}
                    </div>
                    {store.shopLocation && (
                      <div className="text-[11px] text-[#475569]">{store.shopLocation}</div>
                    )}
                    {store.panVatNumber && (
                      <div className="text-[11px] font-mono font-semibold text-[#0F172A]">
                        PAN/VAT: {store.panVatNumber}
                      </div>
                    )}
                    {dispatchContact && (
                      <div className="text-[11px] text-[#64748B] font-mono whitespace-pre-wrap">
                        Dispatch: {dispatchContact}
                      </div>
                    )}
                  </div>

                  <div className="text-right space-y-1 shrink-0">
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-[#64748B]">
                      Packing Slip
                    </div>
                    <div className="font-mono text-sm font-bold text-[#0F172A]">
                      {order.orderNumber}
                    </div>
                    <div className="text-[11px] font-mono text-[#64748B]">
                      {formatTimestamp(order.createdAt)}
                    </div>
                  </div>
                </div>

                {/* Recipient & Courier */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-3 border-b border-[#E2E8F0]">
                  <div className="space-y-0.5">
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-[#64748B]">
                      Deliver To
                    </div>
                    <div className="text-sm font-bold text-[#0F172A]">{order.customerName}</div>
                    {order.customerPhone && (
                      <div className="font-mono text-xs font-semibold text-[#0F172A]">
                        {order.customerPhone}
                      </div>
                    )}
                    <div className="text-[11px] text-[#334155] leading-relaxed">
                      {order.shippingAddress || 'Address to be confirmed'}
                    </div>
                    {order.deliveryZone && (
                      <div className="text-[10px] font-medium text-[#475569]">
                        Zone: {deliveryZoneLabel(order.deliveryZone)}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 sm:text-right">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider font-semibold text-[#64748B]">
                        Payment / Collect
                      </div>
                      <div
                        className={`inline-block mt-0.5 px-2.5 py-1 rounded border text-xs font-bold font-mono ${
                          isCod
                            ? 'bg-[#FEF2F2] border-[#DC2626] text-[#B91C1C]'
                            : 'bg-[#ECFDF5] border-[#16A34A] text-[#047857]'
                        }`}
                      >
                        {isCod
                          ? `COD: COLLECT ${formatMoney(collectAmount, store.currency)}`
                          : `PREPAID (${paymentMethodLabel(order.paymentMethod)})`}
                      </div>
                    </div>

                    <div className="text-[11px] text-[#475569]">
                      <span className="font-semibold text-[#0F172A]">Courier:</span>{' '}
                      {order.courierPartner || store.defaultCourier || 'Unassigned'}
                      {order.trackingNumber && (
                        <div className="font-mono font-semibold text-[#0F172A]">
                          Tracking: {order.trackingNumber}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Line Items */}
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] font-semibold">
                      <th className="py-1.5">Item</th>
                      <th className="py-1.5 text-center w-16">Qty</th>
                      <th className="py-1.5 text-right w-24">Rate</th>
                      <th className="py-1.5 text-right w-24">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {order.items.map((item, iIdx) => (
                      <tr key={`${order.id}-${iIdx}`}>
                        <td className="py-2 font-medium text-[#0F172A]">
                          <span>{item.productName}</span>
                          {item.variant ? (() => {
                            const swatch = resolveColorSwatchFromOption(
                              item.variant,
                              productColorsById.get(item.productId)
                            );
                            return (
                              <span className="inline-flex items-center gap-1 ml-1 font-normal text-[#334155]">
                                <span>(</span>
                                {swatch && (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                                    style={{ backgroundColor: swatch.hex }}
                                  />
                                )}
                                <span>{item.variant})</span>
                              </span>
                            );
                          })() : null}
                          {item.sku ? (
                            <span className="block text-[10px] font-mono text-[#64748B]">
                              SKU: {item.sku}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 text-center font-mono">{item.qty}</td>
                        <td className="py-2 text-right font-mono">
                          {formatMoney(item.unitPrice, store.currency)}
                        </td>
                        <td className="py-2 text-right font-mono font-semibold">
                          {formatMoney(item.qty * item.unitPrice, store.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Totals */}
                <div className="flex justify-end pt-2 border-t border-[#E2E8F0]">
                  <div className="w-56 space-y-1 text-[11px]">
                    <div className="flex justify-between text-[#475569]">
                      <span>Subtotal</span>
                      <span className="font-mono">
                        {formatMoney(order.subtotal, store.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#475569]">
                      <span>Delivery Fee</span>
                      <span className="font-mono">
                        {formatMoney(order.shippingFee, store.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-[#E2E8F0] text-xs font-bold text-[#0F172A]">
                      <span>Total</span>
                      <span className="font-mono">
                        {formatMoney(order.total, store.currency)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 text-[10px] text-[#64748B] flex items-center justify-between gap-2 border-t border-[#F1F5F9]">
                  <span>Thank you for shopping with {store.storeName}!</span>
                  <span>Invoice / Packing Slip</span>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
