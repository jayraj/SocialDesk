import React, { useEffect, useState } from 'react';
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
import { buildCode39SvgMarkup, encodeCode39Bars } from '../../utils/shippingLabel';

export type PackingPrintMode = 'slip' | 'label';
export type BillPaperSize = 'a5' | 'thermal80';

interface PackingSlipModalProps {
  open: boolean;
  orders: Order[];
  products?: Product[];
  store: StoreProfile;
  initialMode?: PackingPrintMode;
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

function getCollectAmount(order: Order): number {
  const shippingFee = Math.max(0, Number(order.shippingFee) || 0);
  const subtotal = Math.max(0, Number(order.subtotal) || 0);
  if (order.paymentMethod === 'cod') {
    return Math.max(0, Number(order.total) || subtotal + shippingFee);
  }
  return 0;
}

const Code39Barcode: React.FC<{ value: string; height?: number }> = ({ value, height = 44 }) => {
  const encoded = encodeCode39Bars(value);
  if (!encoded) return null;
  return (
    <svg
      viewBox={`0 0 ${encoded.totalWidth.toFixed(2)} ${height}`}
      className="w-full max-w-[260px] mx-auto block"
      style={{ height }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Barcode ${encoded.value}`}
    >
      {encoded.bars.map((bar, idx) => (
        <rect
          key={idx}
          x={bar.x}
          y={0}
          width={bar.w}
          height={height}
          fill="#000000"
        />
      ))}
    </svg>
  );
};

function buildShippingLabelHtml(orders: Order[], store: StoreProfile): string {
  const labelsHtml = orders
    .map((order, idx) => {
      const isCod = order.paymentMethod === 'cod';
      const collectAmount = getCollectAmount(order);
      const courierName = (order.courierPartner || store.defaultCourier || 'Local Courier').trim();
      const barcodeValue = (order.trackingNumber || order.orderNumber || '').trim();
      const barcodeSvg = buildCode39SvgMarkup(barcodeValue, 48);
      const dispatchContact = getCourierContact(store, courierName);
      const totalQty = order.items.reduce((sum, i) => sum + Math.max(1, Number(i.qty) || 1), 0);
      const itemsSummary = order.items
        .map((i) => `${i.productName}${i.variant ? ` (${i.variant})` : ''} ×${i.qty}`)
        .join(', ');

      return `
        <article class="label-sheet ${idx < orders.length - 1 ? 'page-break' : ''}">
          <div class="label-top">
            <div>
              <div class="courier-title">${escapeHtml(courierName)}</div>
              <div class="label-sub">${escapeHtml(order.deliveryZone ? deliveryZoneLabel(order.deliveryZone) : 'Standard Delivery')}</div>
            </div>
            <div class="label-order-meta">
              <div class="order-id">${escapeHtml(order.orderNumber)}</div>
              <div class="label-sub">${escapeHtml(formatTimestamp(order.createdAt))}</div>
            </div>
          </div>

          <div class="barcode-block">
            ${barcodeSvg}
            <div class="barcode-text">${escapeHtml(barcodeValue)}</div>
            <div class="barcode-caption">${order.trackingNumber ? 'WAYBILL / CONSIGNMENT ID' : 'ORDER REFERENCE'}</div>
          </div>

          <div class="section">
            <div class="section-tag">Deliver To</div>
            <div class="recipient-name">${escapeHtml(order.customerName)}</div>
            ${order.customerPhone ? `<div class="recipient-phone">${escapeHtml(order.customerPhone)}</div>` : ''}
            <div class="recipient-address">${escapeHtml(order.shippingAddress || 'Address to be confirmed')}</div>
          </div>

          <div class="cod-box ${isCod ? 'is-cod' : 'is-prepaid'}">
            <div class="cod-tag">${isCod ? 'CASH ON DELIVERY · COLLECT' : `PREPAID (${escapeHtml(paymentMethodLabel(order.paymentMethod).toUpperCase())})`}</div>
            <div class="cod-amount">${isCod ? escapeHtml(formatMoney(collectAmount, store.currency)) : `${escapeHtml(formatMoney(0, store.currency))} · Already Paid`}</div>
          </div>

          <div class="bottom-grid">
            <div class="sender-col">
              <div class="section-tag">From</div>
              <div class="sender-name">${escapeHtml(store.storeName)}</div>
              ${store.shopLocation ? `<div class="small-line">${escapeHtml(store.shopLocation)}</div>` : ''}
              ${store.panVatNumber ? `<div class="small-mono">PAN/VAT: ${escapeHtml(store.panVatNumber)}</div>` : ''}
              ${dispatchContact ? `<div class="small-mono">${escapeHtml(dispatchContact)}</div>` : ''}
            </div>
            <div class="parcel-col">
              <div class="section-tag">Parcel</div>
              <div class="parcel-qty">${escapeHtml(totalQty)} item${totalQty === 1 ? '' : 's'}</div>
              <div class="small-line items-clip">${escapeHtml(itemsSummary || 'Order items')}</div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Shipping Label - ${escapeHtml(store.storeName)}</title>
  <style>
    @page {
      size: 100mm 150mm;
      margin: 4mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    }
    .label-sheet {
      width: 92mm;
      min-height: 140mm;
      margin: 0 auto;
      border: 2px solid #000000;
      display: flex;
      flex-direction: column;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .page-break {
      break-after: page;
      page-break-after: always;
    }
    .label-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 2px solid #000000;
    }
    .courier-title {
      font-size: 14px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      line-height: 1.15;
    }
    .label-order-meta {
      text-align: right;
      white-space: nowrap;
    }
    .order-id {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
    }
    .label-sub {
      font-size: 9px;
      color: #334155;
      margin-top: 2px;
    }
    .barcode-block {
      padding: 10px 10px 8px;
      border-bottom: 2px solid #000000;
      text-align: center;
    }
    .barcode-block svg {
      display: block;
      width: 100%;
      max-width: 78mm;
      margin: 0 auto;
    }
    .barcode-text {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.08em;
      margin-top: 4px;
    }
    .barcode-caption {
      font-size: 8px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #475569;
      margin-top: 2px;
    }
    .section {
      padding: 10px;
      border-bottom: 1.5px solid #000000;
      flex: 1;
    }
    .section-tag {
      font-size: 8.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #475569;
      margin-bottom: 3px;
    }
    .recipient-name {
      font-size: 16px;
      font-weight: 800;
      line-height: 1.2;
      color: #000000;
    }
    .recipient-phone {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      font-weight: 700;
      margin-top: 3px;
    }
    .recipient-address {
      font-size: 11px;
      line-height: 1.38;
      margin-top: 4px;
      word-break: break-word;
    }
    .cod-box {
      padding: 9px 10px;
      border-bottom: 2px solid #000000;
      text-align: center;
    }
    .cod-box.is-cod {
      background: #000000;
      color: #ffffff;
    }
    .cod-box.is-prepaid {
      background: #f1f5f9;
      color: #000000;
    }
    .cod-tag {
      font-size: 8.5px;
      font-weight: 800;
      letter-spacing: 0.07em;
    }
    .cod-amount {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 16px;
      font-weight: 800;
      margin-top: 2px;
    }
    .cod-box.is-prepaid .cod-amount {
      font-size: 12px;
    }
    .bottom-grid {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
    }
    .sender-col {
      padding: 8px 10px;
      border-right: 1px solid #000000;
      min-width: 0;
    }
    .parcel-col {
      padding: 8px 10px;
      min-width: 0;
    }
    .sender-name, .parcel-qty {
      font-size: 10.5px;
      font-weight: 700;
    }
    .small-line {
      font-size: 9px;
      line-height: 1.35;
      color: #1e293b;
      margin-top: 2px;
      word-break: break-word;
    }
    .small-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 8.5px;
      line-height: 1.3;
      margin-top: 2px;
      word-break: break-word;
    }
    .items-clip {
      max-height: 36px;
      overflow: hidden;
    }
  </style>
</head>
<body>${labelsHtml}</body>
</html>`;
}

function buildPrintableSlipHtml(
  orders: Order[],
  store: StoreProfile,
  productColorsById: Map<string, string[]>,
  paperSize: BillPaperSize = 'a5'
): string {
  const isThermal = paperSize === 'thermal80';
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
              <div class="section-label">Bill / Invoice</div>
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
            <span>Bill / Invoice</span>
          </footer>
        </article>
      `;
    })
    .join('');

  const pageCss = isThermal
    ? `
    @page {
      size: 80mm auto;
      margin: 3mm;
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
      color: #000000;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 10px;
      line-height: 1.35;
    }
    .slip {
      width: 74mm;
      margin: 0 auto;
      border: 1px dashed #000000;
      padding: 8px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .page-break { break-after: page; page-break-after: always; }
    .slip-header {
      text-align: center;
      padding-bottom: 6px;
      margin-bottom: 6px;
      border-bottom: 1px dashed #000000;
    }
    .header-left, .header-right { min-width: 0; text-align: center; }
    .header-right { margin-top: 4px; }
    .store-name { font-size: 13px; font-weight: 800; line-height: 1.2; color: #000000; }
    .order-num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 700; margin-top: 1px; }
    .section-label { font-size: 8px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; color: #475569; }
    .meta-line { color: #1e293b; font-size: 9px; margin-top: 1px; }
    .meta-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; margin-top: 1px; }
    .muted { color: #334155; }
    .pre { white-space: pre-wrap; }
    .bold { font-weight: 700; }
    .details-grid {
      padding-bottom: 6px;
      margin-bottom: 6px;
      border-bottom: 1px dashed #000000;
    }
    .details-col { min-width: 0; }
    .details-col-right { margin-top: 6px; text-align: left; }
    .buyer-name { font-size: 11px; font-weight: 700; margin-top: 1px; }
    .address { margin-top: 2px; font-size: 9.5px; line-height: 1.3; word-break: break-word; }
    .zone-line { margin-top: 2px; font-size: 8.5px; color: #334155; }
    .pay-badge { display: inline-block; margin-top: 3px; padding: 3px 6px; border: 1px solid #000000; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 700; font-size: 9px; }
    .courier-line { margin-top: 4px; font-size: 9px; }
    .items-table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    .items-table th { text-align: left; padding: 4px 2px; border-bottom: 1px solid #000000; font-size: 8px; font-weight: 700; text-transform: uppercase; }
    .items-table td { padding: 4px 2px; border-bottom: 1px dotted #94a3b8; vertical-align: top; }
    .col-item { word-break: break-word; }
    .col-qty { width: 24px; }
    .col-rate { width: 48px; }
    .col-amount { width: 52px; }
    .item-name { font-weight: 600; }
    .variant-inline { font-weight: 500; }
    .color-dot { display: inline-block; width: 7px; height: 7px; border-radius: 999px; border: 1px solid #94a3b8; vertical-align: -1px; margin-right: 2px; }
    .sku { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 8px; color: #475569; }
    .num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .center { text-align: center !important; }
    .right { text-align: right !important; }
    .totals-section { margin-top: 6px; }
    .totals-box { width: 100%; font-size: 9.5px; }
    .total-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .total-row.grand { margin-top: 3px; padding-top: 4px; border-top: 1.5px solid #000000; font-weight: 800; font-size: 11px; }
    .slip-footer { text-align: center; margin-top: 8px; padding-top: 6px; border-top: 1px dashed #000000; font-size: 8.5px; color: #334155; display: flex; flex-direction: column; gap: 2px; }
    `
    : `
    @page {
      size: 148mm 210mm;
      margin: 8mm;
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
      font-size: 10.5px;
      line-height: 1.38;
    }
    .slip {
      width: 132mm;
      margin: 0 auto;
      border: 1.5px solid #0f172a;
      padding: 12px 14px;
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
      gap: 12px;
      align-items: start;
      padding-bottom: 10px;
      margin-bottom: 10px;
      border-bottom: 1px solid #cbd5e1;
    }
    .header-left { min-width: 0; }
    .header-right { text-align: right; white-space: nowrap; }
    .store-name { font-size: 14.5px; font-weight: 700; line-height: 1.2; color: #0f172a; }
    .order-num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; font-weight: 700; margin-top: 2px; }
    .section-label { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; color: #64748b; }
    .meta-line { color: #475569; font-size: 9.5px; margin-top: 1px; }
    .meta-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9.5px; margin-top: 1px; }
    .muted { color: #475569; }
    .pre { white-space: pre-wrap; }
    .bold { font-weight: 700; }
    .details-grid {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 12px;
      align-items: start;
      padding-bottom: 10px;
      margin-bottom: 10px;
      border-bottom: 1px solid #cbd5e1;
    }
    .details-col { min-width: 0; }
    .details-col-right { text-align: right; }
    .buyer-name { font-size: 12px; font-weight: 700; margin-top: 2px; color: #0f172a; }
    .address { margin-top: 2px; color: #334155; font-size: 10px; line-height: 1.38; word-break: break-word; }
    .zone-line { margin-top: 2px; font-size: 9px; color: #475569; font-weight: 500; }
    .pay-badge { display: inline-block; margin-top: 3px; padding: 3px 7px; border-radius: 3px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 700; font-size: 9.5px; }
    .pay-badge.cod { background: #fef2f2; border: 1px solid #dc2626; color: #b91c1c; }
    .pay-badge.prepaid { background: #ecfdf5; border: 1px solid #16a34a; color: #047857; }
    .courier-line { margin-top: 6px; font-size: 9.5px; color: #334155; }
    .items-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10px; }
    .items-table th { text-align: left; padding: 5px 4px; border-bottom: 1.5px solid #cbd5e1; background: #f8fafc; color: #475569; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    .items-table td { padding: 6px 4px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .col-item { width: auto; word-break: break-word; }
    .col-qty { width: 38px; }
    .col-rate { width: 76px; }
    .col-amount { width: 82px; }
    .item-name { font-weight: 600; color: #0f172a; }
    .variant-inline { font-weight: 500; color: #334155; white-space: nowrap; }
    .color-dot { display: inline-block; width: 8px; height: 8px; border-radius: 999px; border: 1px solid #cbd5e1; vertical-align: -1px; margin-right: 3px; }
    .sku { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 8.5px; color: #64748b; margin-top: 1px; }
    .num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .center { text-align: center !important; }
    .right { text-align: right !important; }
    .totals-section { display: flex; justify-content: flex-end; margin-top: 10px; padding-top: 4px; }
    .totals-box { width: 190px; font-size: 10px; }
    .total-row { display: flex; justify-content: space-between; align-items: center; padding: 2px 0; color: #334155; }
    .total-row.grand { margin-top: 4px; padding-top: 5px; border-top: 1.5px solid #0f172a; font-weight: 700; font-size: 11.5px; color: #0f172a; }
    .slip-footer { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 9px; color: #64748b; }
    `;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Bill / Invoice - ${escapeHtml(store.storeName)}</title>
  <style>${pageCss}</style>
</head>
<body>${slipsHtml}</body>
</html>`;
}

export const PackingSlipModal: React.FC<PackingSlipModalProps> = ({
  open,
  orders,
  products = [],
  store,
  initialMode = 'slip',
  onClose,
}) => {
  const [mode, setMode] = useState<PackingPrintMode>(initialMode);
  const [billSize, setBillSize] = useState<BillPaperSize>('a5');

  useEffect(() => {
    if (open) {
      setMode(initialMode);
    }
  }, [open, initialMode, orders]);

  if (!open || orders.length === 0) return null;

  const productColorsById = new Map<string, string[]>();
  for (const p of products) {
    if (p.colors && p.colors.length > 0) {
      productColorsById.set(p.id, p.colors);
    }
  }

  const handlePrint = () => {
    const html =
      mode === 'label'
        ? buildShippingLabelHtml(orders, store)
        : buildPrintableSlipHtml(orders, store, productColorsById, billSize);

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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'label' ? 'Printable Shipping Labels' : 'Printable Bills and Invoices'}
    >
      <div
        className={`bg-white border border-[#E2E8F0] rounded-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl print:max-w-none print:max-h-none print:border-0 print:rounded-none print:shadow-none ${
          mode === 'label' ? 'max-w-lg' : billSize === 'thermal80' ? 'max-w-md' : 'max-w-2xl'
        }`}
      >
        {/* Toolbar (hidden when printing) */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              {mode === 'label'
                ? `Shipping Label${orders.length > 1 ? `s (${orders.length})` : ''}`
                : `Bill / Invoice${orders.length > 1 ? `s (${orders.length})` : ''}`}
            </h2>
            <p className="text-[11px] text-[#64748B]">
              {mode === 'label'
                ? 'Thermal 4×6" (100×150 mm) parcel label ready to print.'
                : billSize === 'thermal80'
                  ? `80mm thermal receipt${store.panVatNumber ? ` · PAN/VAT #${store.panVatNumber}` : ''}`
                  : `A5 half-sheet (148×210 mm)${store.panVatNumber ? ` · PAN/VAT #${store.panVatNumber}` : ''}`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {mode === 'label'
                  ? `Print ${orders.length > 1 ? 'Labels' : 'Label'}`
                  : `Print ${orders.length > 1 ? 'Bills' : 'Bill'}`}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Clean 2-mode switcher + Bill paper size */}
        <div className="px-5 py-2 border-b border-[#F1F5F9] bg-[#F8FAFC] flex items-center justify-between gap-2 shrink-0 print:hidden">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setMode('label')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === 'label'
                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Shipping Label (4×6&quot;)
            </button>
            <button
              type="button"
              onClick={() => setMode('slip')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === 'slip'
                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Bill / Invoice ({billSize === 'thermal80' ? '80mm' : 'A5'})
            </button>
          </div>

          {mode === 'slip' && (
            <div className="flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setBillSize('a5')}
                className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  billSize === 'a5'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A] hover:bg-white'
                }`}
              >
                A5
              </button>
              <button
                type="button"
                onClick={() => setBillSize('thermal80')}
                className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  billSize === 'thermal80'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A] hover:bg-white'
                }`}
              >
                80mm
              </button>
            </div>
          )}
        </div>

        {/* Printable Body */}
        <div className="printable-packing-slip p-4 sm:p-6 overflow-y-auto space-y-6 bg-[#F8FAFC] print:p-0 print:bg-white print:overflow-visible">
          {mode === 'label'
            ? orders.map((order, idx) => {
                const isCod = order.paymentMethod === 'cod';
                const collectAmount = getCollectAmount(order);
                const courierName = (
                  order.courierPartner ||
                  store.defaultCourier ||
                  'Local Courier'
                ).trim();
                const barcodeValue = (order.trackingNumber || order.orderNumber || '').trim();
                const dispatchContact = getCourierContact(store, courierName);
                const totalQty = order.items.reduce(
                  (sum, i) => sum + Math.max(1, Number(i.qty) || 1),
                  0
                );
                const itemsSummary = order.items
                  .map(
                    (i) => `${i.productName}${i.variant ? ` (${i.variant})` : ''} ×${i.qty}`
                  )
                  .join(', ');

                return (
                  <article
                    key={order.id}
                    className={`bg-white border-2 border-[#0F172A] mx-auto w-full max-w-[360px] text-[#0F172A] flex flex-col shadow-xs ${
                      idx < orders.length - 1 ? 'print:break-after-page' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 border-b-2 border-[#0F172A]">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold uppercase tracking-tight leading-tight">
                          {courierName}
                        </div>
                        <div className="text-[10px] text-[#475569] mt-0.5">
                          {order.deliveryZone
                            ? deliveryZoneLabel(order.deliveryZone)
                            : 'Standard Delivery'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-xs font-bold">{order.orderNumber}</div>
                        <div className="text-[10px] text-[#475569] mt-0.5">
                          {formatTimestamp(order.createdAt)}
                        </div>
                      </div>
                    </div>

                    <div className="px-3.5 py-3 border-b-2 border-[#0F172A] text-center">
                      <Code39Barcode value={barcodeValue} height={46} />
                      <div className="font-mono text-sm font-extrabold tracking-widest mt-1.5">
                        {barcodeValue}
                      </div>
                      <div className="text-[9px] font-bold tracking-widest text-[#475569] uppercase mt-0.5">
                        {order.trackingNumber ? 'Waybill / Consignment ID' : 'Order Reference'}
                      </div>
                    </div>

                    <div className="px-3.5 py-3 border-b-2 border-[#0F172A] space-y-0.5">
                      <div className="text-[9px] font-extrabold uppercase tracking-widest text-[#475569]">
                        Deliver To
                      </div>
                      <div className="text-base font-extrabold leading-tight">
                        {order.customerName}
                      </div>
                      {order.customerPhone && (
                        <div className="font-mono text-sm font-bold">{order.customerPhone}</div>
                      )}
                      <div className="text-xs leading-snug text-[#1E293B] pt-0.5">
                        {order.shippingAddress || 'Address to be confirmed'}
                      </div>
                    </div>

                    <div
                      className={`px-3.5 py-2.5 border-b-2 border-[#0F172A] text-center ${
                        isCod ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#0F172A]'
                      }`}
                    >
                      <div className="text-[9px] font-extrabold uppercase tracking-widest">
                        {isCod
                          ? 'Cash on Delivery · Collect'
                          : `Prepaid (${paymentMethodLabel(order.paymentMethod)})`}
                      </div>
                      <div className="font-mono font-extrabold text-base mt-0.5 tabular-nums">
                        {isCod
                          ? formatMoney(collectAmount, store.currency)
                          : `${formatMoney(0, store.currency)} · Already Paid`}
                      </div>
                    </div>

                    <div className="grid grid-cols-[1.15fr_0.85fr] divide-x divide-[#0F172A] text-[10px]">
                      <div className="px-3 py-2 space-y-0.5 min-w-0">
                        <div className="text-[8.5px] font-extrabold uppercase tracking-widest text-[#475569]">
                          From
                        </div>
                        <div className="font-bold text-[11px] truncate">{store.storeName}</div>
                        {store.shopLocation && (
                          <div className="text-[#334155] leading-snug">{store.shopLocation}</div>
                        )}
                        {store.panVatNumber && (
                          <div className="font-mono text-[9.5px]">
                            PAN/VAT: {store.panVatNumber}
                          </div>
                        )}
                        {dispatchContact && (
                          <div className="font-mono text-[9px] text-[#334155] break-words">
                            {dispatchContact}
                          </div>
                        )}
                      </div>
                      <div className="px-3 py-2 space-y-0.5 min-w-0">
                        <div className="text-[8.5px] font-extrabold uppercase tracking-widest text-[#475569]">
                          Parcel
                        </div>
                        <div className="font-bold text-[11px]">
                          {totalQty} item{totalQty === 1 ? '' : 's'}
                        </div>
                        <div className="text-[#334155] leading-snug line-clamp-3">
                          {itemsSummary || 'Order items'}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })
            : orders.map((order, idx) => {
                const isCod = order.paymentMethod === 'cod';
                const collectAmount = isCod ? order.total : 0;
                const dispatchContact = getCourierContact(
                  store,
                  order.courierPartner || store.defaultCourier
                );

                return (
                  <article
                    key={order.id}
                    className={`bg-white border border-dashed border-[#94A3B8] mx-auto w-full text-[#0F172A] print:border-[#0F172A] print:rounded-none ${
                      billSize === 'thermal80'
                        ? 'max-w-[300px] rounded-md p-3 space-y-3 text-[11px]'
                        : 'max-w-[520px] rounded-xl p-5 space-y-4 text-xs'
                    } ${idx < orders.length - 1 ? 'print:break-after-page' : ''}`}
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
                          Bill / Invoice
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
                        <div className="text-sm font-bold text-[#0F172A]">
                          {order.customerName}
                        </div>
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
                              {item.variant
                                ? (() => {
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
                                  })()
                                : null}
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
                      <span>Bill / Invoice</span>
                    </div>
                  </article>
                );
              })}
        </div>
      </div>
    </div>
  );
};
