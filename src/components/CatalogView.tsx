import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Facebook,
  FileSpreadsheet,
  Image as ImageIcon,
  Instagram,
  Link2,
  Minus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  adjustProductStock,
  clearStoreSealedMetaConnection,
  deleteMediaAssetRecord,
  FacebookPagePhotoPost,
  fetchConnectedFacebookPagePosts,
  linkPostIdsToProduct,
  loadStoreSealedMetaConnection,
  removeProduct,
  saveMediaAssetRecord,
  saveProduct,
  saveStoreSealedMetaConnection,
  setProductActive,
  syncImportedProducts,
  syncPublicStorefront,
  updateStoreMetaConnection,
  uploadStoreMediaFile,
} from '../services/storeService';
import { MediaAsset, Product, StoreProfile } from '../types/socialdesk';
import { parseLinkedPostIdsInput } from '../utils/commentAutoReply';
import { formatMoney } from '../utils/formatters';
import { buildProductCheckoutUrl, buildShopStorefrontUrl } from '../utils/paymentQr';
import {
  COLOR_PRESETS,
  formatColorLabels,
  formatColorToken,
  isLightSwatchHex,
  parseColorToken,
  sanitizeColorsList,
} from '../utils/productColors';
import { CollapsibleSection } from './ui/CollapsibleSection';
import { ResponsiveSheet } from './ui/ResponsiveSheet';

interface CatalogViewProps {
  storeId: string;
  isOwner: boolean;
  isDemo?: boolean;
  onDemoSaveProduct?: (
    product: {
      sku: string;
      name: string;
      price: number;
      stock: number;
      variants: string[];
      colors?: string[];
      description: string;
      imageUrl?: string;
      linkedPostIds?: string[];
      active: boolean;
    },
    editingId?: string
  ) => void;
  onDemoDeleteProduct?: (productId: string) => void;
  onDemoStepStock?: (productId: string, nextStock: number, nextActive: boolean) => void;
  store: StoreProfile;
  products: Product[];
  mediaAssets?: MediaAsset[];
  onMediaChanged?: () => void;
  onOpenPaymentSetup?: () => void;
  onOpenChannelSetup?: () => void;
  onShowToast: (msg: string) => void;
}

const HOOK_PRESETS = [
  '🔥 Back in Stock — Selling Fast!',
  '✨ New Drop Just Arrived!',
  '⚡ Limited Pieces Left — Grab Yours Today!',
];

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCatalogCsv(text: string): Array<{
  sku: string;
  name: string;
  price: number;
  stock: number;
  variants: string[];
  colors?: string[];
  description: string;
  imageUrl?: string;
  active: boolean;
}> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstRow = parseCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  const hasHeader =
    firstRow.includes('name') ||
    firstRow.includes('product') ||
    firstRow.includes('sku') ||
    firstRow.includes('price');

  const dataRows = hasHeader ? lines.slice(1) : lines;
  const colIdx = (names: string[], fallback: number): number => {
    if (!hasHeader) return fallback;
    const found = firstRow.findIndex((h) => names.includes(h));
    return found >= 0 ? found : -1;
  };

  const skuIdx = colIdx(['sku', 'retailer_id', 'code'], 0);
  const nameIdx = colIdx(['name', 'product', 'title', 'item'], 1);
  const priceIdx = colIdx(['price', 'unit_price', 'amount'], 2);
  const stockIdx = colIdx(['stock', 'qty', 'quantity', 'inventory'], 3);
  const varIdx = colIdx(['variants', 'variant', 'sizes', 'options'], 4);
  const colorIdx = colIdx(['colors', 'color', 'colours', 'colour'], -1);
  const descIdx = colIdx(['description', 'info', 'details'], 5);
  const imgIdx = colIdx(['image_url', 'imageurl', 'image', 'photo'], -1);
  const activeIdx = colIdx(['active', 'status', 'available'], 6);

  const items: Array<{
    sku: string;
    name: string;
    price: number;
    stock: number;
    variants: string[];
    colors?: string[];
    description: string;
    imageUrl?: string;
    active: boolean;
  }> = [];

  dataRows.forEach((rawLine, idx) => {
    const cols = parseCsvLine(rawLine);
    const rawName = (nameIdx >= 0 ? cols[nameIdx] : cols[0]) ?? '';
    if (!rawName.trim()) return;

    const rawSku = (skuIdx >= 0 ? cols[skuIdx] : '') || `CSV-${idx + 1}`;
    const rawPrice = Number.parseFloat(((priceIdx >= 0 ? cols[priceIdx] : '0') || '0').replace(/[^0-9.]/g, ''));
    const rawStock = Number.parseInt(((stockIdx >= 0 ? cols[stockIdx] : '10') || '10').replace(/[^0-9-]/g, ''), 10);
    const rawVar = (varIdx >= 0 ? cols[varIdx] : '') ?? '';
    const rawColors = (colorIdx >= 0 ? cols[colorIdx] : '') ?? '';
    const rawDesc = (descIdx >= 0 ? cols[descIdx] : '') ?? '';
    const rawImg = (imgIdx >= 0 ? cols[imgIdx] : '') ?? '';
    const rawActive = ((activeIdx >= 0 ? cols[activeIdx] : 'true') ?? 'true').toLowerCase();

    const stock = Number.isFinite(rawStock) ? Math.max(0, rawStock) : 10;
    const active = rawActive !== 'false' && rawActive !== '0' && rawActive !== 'no' && stock > 0;
    const parsedColors = colorIdx >= 0
      ? sanitizeColorsList(rawColors.split(/[;|]/).map((c) => c.trim()).filter(Boolean))
      : undefined;

    items.push({
      sku: rawSku.trim(),
      name: rawName.trim(),
      price: Number.isFinite(rawPrice) ? Math.max(0, rawPrice) : 0,
      stock,
      variants: rawVar
        .split(/[;|]/)
        .map((v) => v.trim())
        .filter(Boolean),
      ...(parsedColors !== undefined ? { colors: parsedColors } : {}),
      description: rawDesc.trim(),
      ...(rawImg.trim() ? { imageUrl: rawImg.trim() } : {}),
      active,
    });
  });

  return items;
}

function resizeImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        try {
          const maxDim = 1400;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Could not process image.'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        } catch {
          reject(new Error('Could not compress selected image.'));
        }
      };
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  storeId,
  isOwner,
  isDemo = false,
  onDemoSaveProduct,
  onDemoDeleteProduct,
  onDemoStepStock,
  store,
  products,
  mediaAssets = [],
  onMediaChanged,
  onOpenPaymentSetup,
  onOpenChannelSetup,
  onShowToast,
}) => {
  const [syncingMetaCatalog, setSyncingMetaCatalog] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'out_of_stock' | 'paused'>('all');
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<Product | null>(null);

  // Add/Edit Product Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('0');
  const [stock, setStock] = useState('10');
  const [variantsInput, setVariantsInput] = useState('');
  const [colors, setColors] = useState<string[]>([]);
  const [colorDraft, setColorDraft] = useState('');
  const [colorHexDraft, setColorHexDraft] = useState('#2563EB');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [linkedPostIdsInput, setLinkedPostIdsInput] = useState('');
  const [uploadingModalImage, setUploadingModalImage] = useState(false);
  const [modalImageBroken, setModalImageBroken] = useState(false);
  const [active, setActive] = useState(true);
  const [savingProduct, setSavingProduct] = useState(false);
  const [optimisticStocks, setOptimisticStocks] = useState<Record<string, number>>({});
  const pendingStockTargetRef = useRef<Record<string, number>>({});
  const stockCommitTimersRef = useRef<Record<string, number>>({});
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});
  const [brokenMediaIds, setBrokenMediaIds] = useState<Record<string, boolean>>({});
  const cleanedMediaRef = useRef<Set<string>>(new Set());
  const [fbPostsOpen, setFbPostsOpen] = useState(false);
  const [loadingFbPosts, setLoadingFbPosts] = useState(false);
  const [fbPostsError, setFbPostsError] = useState<string | null>(null);
  const [fbPagePosts, setFbPagePosts] = useState<FacebookPagePhotoPost[]>([]);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [copiedPitchId, setCopiedPitchId] = useState<string | null>(null);
  const [copiedShopLink, setCopiedShopLink] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileActionProduct, setMobileActionProduct] = useState<Product | null>(null);

  useEffect(() => {
    const timers = stockCommitTimersRef.current;
    return () => {
      Object.values(timers).forEach((timerId) => window.clearTimeout(timerId));
    };
  }, []);

  const validMediaAssets = useMemo(
    () =>
      mediaAssets.filter(
        (asset) => !brokenMediaIds[asset.id] && !/\/api\/media\//i.test(asset.url)
      ),
    [mediaAssets, brokenMediaIds]
  );

  // Proactively purge legacy ephemeral /api/media/... records that vanish on container restarts
  useEffect(() => {
    if (isDemo || !isOwner) return;
    for (const asset of mediaAssets) {
      if (/\/api\/media\//i.test(asset.url) && !cleanedMediaRef.current.has(asset.id)) {
        cleanedMediaRef.current.add(asset.id);
        void deleteMediaAssetRecord(storeId, asset.id, asset.storagePath)
          .then(() => onMediaChanged?.())
          .catch(() => {});
      }
    }
  }, [isDemo, isOwner, mediaAssets, onMediaChanged, storeId]);

  const handleMediaAssetError = (asset: MediaAsset) => {
    setBrokenMediaIds((prev) => (prev[asset.id] ? prev : { ...prev, [asset.id]: true }));
    if (isOwner && !isDemo && !cleanedMediaRef.current.has(asset.id)) {
      cleanedMediaRef.current.add(asset.id);
      void deleteMediaAssetRecord(storeId, asset.id, asset.storagePath)
        .then(() => onMediaChanged?.())
        .catch(() => {});
    }
  };

  const handleToggleFbPostPicker = async () => {
    if (fbPostsOpen) {
      setFbPostsOpen(false);
      return;
    }
    setFbPostsOpen(true);
    if (fbPagePosts.length > 0 || loadingFbPosts) return;
    setLoadingFbPosts(true);
    setFbPostsError(null);
    try {
      const posts = await fetchConnectedFacebookPagePosts(storeId);
      setFbPagePosts(posts);
      if (posts.length === 0) {
        setFbPostsError('No Facebook Page photo posts found yet.');
      }
    } catch (err: unknown) {
      setFbPostsError(
        err instanceof Error ? err.message : 'Could not load posts from your Facebook Page.'
      );
    } finally {
      setLoadingFbPosts(false);
    }
  };

  const handleSelectFbPostPhoto = (post: FacebookPagePhotoPost) => {
    setImageUrl(post.imageUrl);
    setModalImageBroken(false);
    const existingIds = parseLinkedPostIdsInput(linkedPostIdsInput);
    if (!existingIds.includes(post.id)) {
      setLinkedPostIdsInput([...existingIds, post.id].join(', '));
    }
    setFbPostsOpen(false);
    onShowToast('Selected photo from Facebook Page post & linked post ID.');
  };

  const shopStorefrontUrl = useMemo(
    () =>
      buildShopStorefrontUrl({
        origin: typeof window !== 'undefined' ? window.location.origin : '',
        storeId,
      }),
    [storeId]
  );

  const handleCopyShopLink = () => {
    if (!shopStorefrontUrl) return;
    void navigator.clipboard.writeText(shopStorefrontUrl);
    setCopiedShopLink(true);
    onShowToast('Shop storefront link copied. Share it in your bio or DMs.');
    window.setTimeout(() => setCopiedShopLink(false), 2000);
  };

  const buildProductSharePitch = (p: Product) => {
    const url = buildProductCheckoutUrl({
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      storeId,
      productId: p.id,
    });
    const lines = [
      `${p.name} — ${formatMoney(p.price, store.currency)}`,
      ...(p.variants.length > 0 ? [`Options: ${p.variants.join(', ')}`] : []),
      ...(p.colors && p.colors.length > 0 ? [`Colors: ${formatColorLabels(p.colors)}`] : []),
      `Order here: ${url}`,
    ];
    return { url, text: lines.join('\n') };
  };

  const handleCopyProductPitch = (p: Product) => {
    const { text } = buildProductSharePitch(p);
    if (isOwner) void syncPublicStorefront(storeId, store);
    void navigator.clipboard.writeText(text);
    setCopiedPitchId(p.id);
    onShowToast(`Copied pitch & link for ${p.name}`);
    window.setTimeout(() => {
      setCopiedPitchId((prev) => (prev === p.id ? null : prev));
    }, 1800);
  };

  const handleShareProduct = async (p: Product) => {
    const { url, text } = buildProductSharePitch(p);
    if (isOwner) void syncPublicStorefront(storeId, store);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: p.name, text, url });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    handleCopyProductPitch(p);
  };

  const getEffectiveStock = (p: Product): number => {
    if (optimisticStocks[p.id] !== undefined) return optimisticStocks[p.id];
    return Math.max(0, Math.round(Number(p.stock) || 0));
  };

  // Social Post Composer Modal
  const [publishProduct, setPublishProduct] = useState<Product | null>(null);
  const [selectedFbPageIds, setSelectedFbPageIds] = useState<string[]>([]);
  const [selectedIgTargets, setSelectedIgTargets] = useState<string[]>([]);
  const [publishResults, setPublishResults] = useState<
    Array<{
      channel: 'facebook' | 'instagram';
      pageId: string;
      label: string;
      ok: boolean;
      postId: string | null;
      error: string | null;
    }>
  >([]);
  const [postHook, setPostHook] = useState(HOOK_PRESETS[0]);
  const [postSku, setPostSku] = useState('');
  const [postShortDesc, setPostShortDesc] = useState('');
  const [postImageUrl, setPostImageUrl] = useState('');
  const [postImageDataUrl, setPostImageDataUrl] = useState('');
  const [postUploadedFileName, setPostUploadedFileName] = useState('');
  const [uploadingPostImage, setUploadingPostImage] = useState(false);
  const [saveImageToCatalog, setSaveImageToCatalog] = useState(true);
  const [postCta, setPostCta] = useState('Comment "pp" or message us directly to order!');
  const [publishingPost, setPublishingPost] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishMetaStatus, setPublishMetaStatus] = useState<{
    sessionConnected: boolean;
    availablePages: Array<{ pageId: string; pageName: string; igUsername: string }>;
    connectedStorePage: { pageId: string; pageName: string; igUsername: string } | null;
    connectedStorePages: Array<{ pageId: string; pageName: string; igUsername: string }>;
    lastDiagnostic?: { status: string; detail: string } | null;
  } | null>(null);
  const [publishSelectedPageId, setPublishSelectedPageId] = useState('');
  const [bindingPublishPage, setBindingPublishPage] = useState(false);

  const refreshPublishMetaStatus = useCallback(async () => {
    if (isDemo || !isOwner) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      let res = await fetch(`/api/social-connect/meta/status?storeId=${encodeURIComponent(storeId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
      });
      if (!res.ok) return;
      let data = (await res.json()) as {
        sessionConnected?: boolean;
        availablePages?: Array<{ pageId: string; pageName: string; igUsername: string }>;
        connectedStorePage?: { pageId: string; pageName: string; igUsername: string } | null;
        connectedStorePages?: Array<{ pageId: string; pageName: string; igUsername: string }>;
        lastDiagnostic?: { status: string; detail: string } | null;
      };

      if (!data.connectedStorePage && store.metaPageId) {
        const saved = await loadStoreSealedMetaConnection(storeId);
        if (saved?.sealedToken) {
          const hydrateRes = await fetch('/api/social-connect/meta/hydrate', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
          });
          if (hydrateRes.ok) {
            res = await fetch(`/api/social-connect/meta/status?storeId=${encodeURIComponent(storeId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              credentials: 'include',
            });
            if (res.ok) {
              data = (await res.json()) as typeof data;
            }
          } else {
            const hydrateErr = (await hydrateRes.json().catch(() => ({}))) as {
              resetRequired?: boolean;
            };
            if (hydrateErr.resetRequired) {
              await clearStoreSealedMetaConnection(storeId);
              await updateStoreMetaConnection(storeId, {
                metaPageId: '',
                metaPageName: '',
                metaIgUsername: '',
              });
            }
          }
        }
      }

      const pages = Array.isArray(data.availablePages) ? data.availablePages : [];
      const connectedPages = Array.isArray(data.connectedStorePages) && data.connectedStorePages.length > 0
        ? data.connectedStorePages
        : data.connectedStorePage
          ? [data.connectedStorePage]
          : [];
      setPublishMetaStatus({
        sessionConnected: Boolean(data.sessionConnected),
        availablePages: pages,
        connectedStorePage: data.connectedStorePage ?? null,
        connectedStorePages: connectedPages,
        lastDiagnostic: data.lastDiagnostic ?? null,
      });
      if (connectedPages.length > 0) {
        const fbIds = connectedPages.map((p) => p.pageId).filter(Boolean);
        const igIds = connectedPages
          .filter((p) => Boolean((p.igUsername || '').trim()))
          .map((p) => (p.igUsername || '').replace(/^@/, '').trim().toLowerCase());
        setSelectedFbPageIds(fbIds);
        setSelectedIgTargets(Array.from(new Set(igIds)));
      }
      if (pages.length > 0) {
        setPublishSelectedPageId((prev) =>
          prev && pages.some((p) => p.pageId === prev) ? prev : pages[0].pageId
        );
      }
      if (
        data.connectedStorePage?.pageId &&
        (data.connectedStorePage.pageId !== (store.metaPageId ?? '') ||
          data.connectedStorePage.pageName !== (store.metaPageName ?? '') ||
          data.connectedStorePage.igUsername !== (store.metaIgUsername ?? ''))
      ) {
        void updateStoreMetaConnection(storeId, {
          metaPageId: data.connectedStorePage.pageId,
          metaPageName: data.connectedStorePage.pageName,
          metaIgUsername: data.connectedStorePage.igUsername,
        });
      }
    } catch {
      // Ignore transient status lookup errors
    }
  }, [isDemo, isOwner, store.metaIgUsername, store.metaPageId, store.metaPageName, storeId]);

  useEffect(() => {
    if (publishProduct) {
      void refreshPublishMetaStatus();
    }
  }, [publishProduct, refreshPublishMetaStatus]);

  const handleBindPublishPage = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || !publishSelectedPageId || bindingPublishPage) return;
    setBindingPublishPage(true);
    setPublishError(null);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/social-connect/meta/select-page', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ storeId, pageId: publishSelectedPageId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        pageId?: string;
        pageName?: string;
        igUsername?: string;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.pageId) {
        const msg = data.error || 'Could not bind selected Facebook Page.';
        setPublishError(msg);
        onShowToast(msg);
        return;
      }
      if (data.sealedConnection) {
        await saveStoreSealedMetaConnection(storeId, data.pageId, data.sealedConnection);
      }
      await updateStoreMetaConnection(storeId, {
        metaPageId: data.pageId,
        metaPageName: data.pageName || 'Facebook Page',
        metaIgUsername: data.igUsername || '',
      });
      onShowToast(`Connected ${data.pageName}${data.igUsername ? ` (${data.igUsername})` : ''}!`);
      await refreshPublishMetaStatus();
    } finally {
      setBindingPublishPage(false);
    }
  };

  const uploadProductPhoto = async (
    file: File,
    labelHint?: string
  ): Promise<{
    dataUrl: string;
    savedUrl: string;
    source: 'firebase_storage' | 'server_media';
    provider?: 'cloudinary' | 'local_disk';
  }> => {
    const dataUrl = await resizeImageFileToDataUrl(file);
    const uploaded = await uploadStoreMediaFile(storeId, dataUrl, file.name);
    const isPersistent =
      uploaded.source === 'firebase_storage' || uploaded.provider === 'cloudinary';
    if (uploaded.url && isOwner && isPersistent) {
      try {
        await saveMediaAssetRecord(storeId, {
          url: uploaded.url,
          label: (labelHint || file.name || 'Product photo').slice(0, 120),
          storagePath: uploaded.storagePath,
          source: uploaded.source,
        });
        onMediaChanged?.();
      } catch {
        // Non-fatal if library indexing fails
      }
    }
    return {
      dataUrl,
      savedUrl: uploaded.url,
      source: uploaded.source,
      provider: uploaded.provider,
    };
  };

  const handleDeleteMediaAsset = async (asset: MediaAsset) => {
    if (!isOwner) return;
    try {
      await deleteMediaAssetRecord(storeId, asset.id, asset.storagePath);
      if (imageUrl.trim() === asset.url) setImageUrl('');
      if (postImageUrl.trim() === asset.url) setPostImageUrl('');
      onMediaChanged?.();
      onShowToast('Removed image from Media Library.');
    } catch {
      onShowToast('Could not remove image from Media Library.');
    }
  };

  const composedPostPreview = useMemo(() => {
    if (!publishProduct) return '';
    const lines: string[] = [];
    if (postHook.trim()) {
      lines.push(postHook.trim(), '');
    }
    const cleanSku = postSku.trim();
    lines.push(`${publishProduct.name}${cleanSku ? ` · SKU: ${cleanSku}` : ''}`);
    lines.push(
      `Price: ${formatMoney(publishProduct.price, store.currency)} · Stock: ${publishProduct.stock} available`
    );
    if (publishProduct.colors && publishProduct.colors.length > 0) {
      lines.push(`Colors: ${formatColorLabels(publishProduct.colors)}`);
    }
    if (publishProduct.variants.length > 0) {
      lines.push(`Options: ${publishProduct.variants.join(', ')}`);
    }
    if (postShortDesc.trim()) {
      lines.push('', postShortDesc.trim());
    }
    if (postCta.trim()) {
      lines.push('', postCta.trim());
    }
    return lines.join('\n').trim();
  }, [publishProduct, postHook, postSku, postShortDesc, postCta, store.currency]);

  const connectedDestinations = useMemo(() => {
    const pages =
      publishMetaStatus?.connectedStorePages && publishMetaStatus.connectedStorePages.length > 0
        ? publishMetaStatus.connectedStorePages
        : store.metaPageId
          ? [
              {
                pageId: store.metaPageId,
                pageName: store.metaPageName || 'Facebook Page',
                igUsername: store.metaIgUsername || '',
              },
            ]
          : [];
    const igAccounts: Array<{ key: string; handle: string; pageName: string; pageId: string }> = [];
    const seenIg = new Set<string>();
    for (const pg of pages) {
      const raw = (pg.igUsername || '').replace(/^@/, '').trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (seenIg.has(key)) continue;
      seenIg.add(key);
      igAccounts.push({
        key,
        handle: `@${raw}`,
        pageName: pg.pageName || 'Facebook Page',
        pageId: pg.pageId,
      });
    }
    return { fbPages: pages, igAccounts };
  }, [publishMetaStatus, store.metaIgUsername, store.metaPageId, store.metaPageName]);

  const selectedDestinationCount = selectedFbPageIds.length + selectedIgTargets.length;

  const openPublishModal = (p: Product) => {
    if (!isOwner) return;
    setPublishProduct(p);
    setPublishResults([]);
    setPostHook(
      p.stock <= 5 && p.stock > 0
        ? `⚡ Only ${p.stock} left — grab yours before it sells out!`
        : HOOK_PRESETS[0]
    );
    setPostSku(p.sku || '');
    setPostShortDesc(p.description || '');
    setPostImageUrl(p.imageUrl || '');
    setPostImageDataUrl('');
    setPostUploadedFileName('');
    setSaveImageToCatalog(true);
    setPostCta('Comment "pp" or message us directly to order!');
    setPublishError(null);
    if (connectedDestinations.fbPages.length > 0) {
      setSelectedFbPageIds(connectedDestinations.fbPages.map((pg) => pg.pageId).filter(Boolean));
    } else {
      setSelectedFbPageIds([]);
    }
    if (connectedDestinations.igAccounts.length > 0) {
      setSelectedIgTargets(connectedDestinations.igAccounts.map((ig) => ig.key));
    } else {
      setSelectedIgTargets([]);
    }
  };

  const handleUploadModalImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingModalImage(true);
    try {
      const { savedUrl, source, provider } = await uploadProductPhoto(file, name.trim() || file.name);
      if (!savedUrl) {
        onShowToast('Could not save image. Please pick a Facebook Page photo or paste an HTTPS link.');
        return;
      }
      setImageUrl(savedUrl);
      setModalImageBroken(false);
      if (source === 'firebase_storage' || provider === 'cloudinary') {
        onShowToast('Saved to permanent Media Library.');
      } else {
        onShowToast('Image attached. Publish to your Facebook Page to host it on Facebook permanently.');
      }
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not upload image.');
    } finally {
      setUploadingModalImage(false);
    }
  };

  const handleUploadPostImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPublishError(null);
    setUploadingPostImage(true);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      let savedUrl = '';
      let isPersistent = false;
      try {
        const uploaded = await uploadStoreMediaFile(storeId, dataUrl, file.name);
        isPersistent =
          uploaded.source === 'firebase_storage' || uploaded.provider === 'cloudinary';
        if (isPersistent && uploaded.url) {
          savedUrl = uploaded.url;
          if (isOwner) {
            await saveMediaAssetRecord(storeId, {
              url: uploaded.url,
              label: (publishProduct?.name || file.name || 'Product photo').slice(0, 120),
              storagePath: uploaded.storagePath,
              source: uploaded.source,
            }).catch(() => {});
            onMediaChanged?.();
          }
        }
      } catch {
        // Upload directly to Facebook via dataUrl even if server storage isn't available
      }
      setPostImageDataUrl(isPersistent ? '' : dataUrl);
      setPostUploadedFileName(file.name);
      setPostImageUrl(savedUrl);
      onShowToast(
        isPersistent
          ? 'Image saved to Cloud Storage & Media Library.'
          : 'Photo ready. Once posted, Facebook’s image link will be saved to this product.'
      );
    } catch (err: unknown) {
      setPublishError(err instanceof Error ? err.message : 'Could not load image file.');
    } finally {
      setUploadingPostImage(false);
    }
  };

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !publishProduct || publishingPost) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setPublishError(null);
    setPublishingPost(true);
    try {
      const token = await currentUser.getIdToken();

      // Hydrate sealed Meta Page connection from Firestore if the server restarted
      try {
        const saved = await loadStoreSealedMetaConnection(storeId);
        if (saved?.sealedToken) {
          const hydrateRes = await fetch('/api/social-connect/meta/hydrate', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
          });
          if (!hydrateRes.ok) {
            const hydrateErr = (await hydrateRes.json().catch(() => null)) as {
              keyMismatch?: boolean;
              resetRequired?: boolean;
              error?: string;
            } | null;
            if (hydrateErr?.resetRequired) {
              await clearStoreSealedMetaConnection(storeId);
              await updateStoreMetaConnection(storeId, {
                metaPageId: '',
                metaPageName: '',
                metaIgUsername: '',
              });
              setPublishError(
                hydrateErr.error || 'Meta connection was reset. Click Connect / Reconnect Page.'
              );
              onShowToast(
                hydrateErr.error || 'Meta connection was reset. Click Connect / Reconnect Page.'
              );
              return;
            }
            if (hydrateErr?.keyMismatch && hydrateErr.error) {
              setPublishError(hydrateErr.error);
              onShowToast(hydrateErr.error);
              return;
            }
          }
        }
      } catch {
        // Proceed and let /api/channels/post-social return authoritative status
      }

      if (selectedFbPageIds.length === 0 && selectedIgTargets.length === 0) {
        setPublishError('Select at least one Facebook Page or Instagram handle to publish to.');
        return;
      }

      setPublishResults([]);
      const res = await fetch('/api/channels/post-social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          targetPageIds: selectedFbPageIds,
          targetIgAccountIds: selectedIgTargets,
          hook: postHook.trim(),
          sku: postSku.trim(),
          name: publishProduct.name,
          priceFormatted: formatMoney(publishProduct.price, store.currency),
          stock: publishProduct.stock,
          variants: publishProduct.variants,
          description: postShortDesc.trim(),
          message: composedPostPreview,
          imageUrl: postImageDataUrl ? '' : postImageUrl.trim(),
          imageDataUrl: postImageDataUrl || '',
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        fbOk?: boolean;
        fbPostId?: string | null;
        fbPostIds?: string[];
        fbImageUrl?: string | null;
        fbImageUrls?: string[];
        fbError?: string | null;
        igOk?: boolean;
        igPostId?: string | null;
        igPostIds?: string[];
        igError?: string | null;
        results?: Array<{
          channel: 'facebook' | 'instagram';
          pageId: string;
          label: string;
          ok: boolean;
          postId: string | null;
          error: string | null;
        }>;
        error?: string;
      };

      const targetResults = Array.isArray(data.results) ? data.results : [];
      if (targetResults.length > 0) {
        setPublishResults(targetResults);
      }

      if (!res.ok || !data.ok) {
        const errMsg = data.error || 'Meta declined publishing this post.';
        setPublishError(errMsg);
        onShowToast(errMsg);
        return;
      }

      const allFbIds = Array.isArray(data.fbPostIds)
        ? data.fbPostIds
        : data.fbPostId
          ? [data.fbPostId]
          : [];
      const allIgIds = Array.isArray(data.igPostIds)
        ? data.igPostIds
        : data.igPostId
          ? [data.igPostId]
          : [];
      const publishedPostIds = [...allFbIds, ...allIgIds].filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      );
      const persistedImageUrl = postImageUrl.trim();
      const nonEphemeralManualUrl =
        persistedImageUrl && !/\/api\/media\//i.test(persistedImageUrl) ? persistedImageUrl : '';
      const resolvedCatalogImageUrl =
        (typeof data.fbImageUrl === 'string' && data.fbImageUrl.startsWith('https://')
          ? data.fbImageUrl
          : '') || nonEphemeralManualUrl;
      const shouldSaveImage = Boolean(
        saveImageToCatalog &&
          resolvedCatalogImageUrl &&
          resolvedCatalogImageUrl !== (publishProduct.imageUrl ?? '')
      );
      if (publishedPostIds.length > 0 || shouldSaveImage) {
        try {
          await linkPostIdsToProduct(
            storeId,
            publishProduct.id,
            publishedPostIds,
            publishProduct.linkedPostIds ?? [],
            shouldSaveImage ? resolvedCatalogImageUrl : undefined
          );
        } catch {
          // Publish already succeeded; ignore non-fatal catalog sync error
        }
      }
      if (
        typeof data.fbImageUrl === 'string' &&
        data.fbImageUrl.startsWith('https://') &&
        isOwner &&
        !isDemo &&
        !mediaAssets.some((a) => a.url === data.fbImageUrl)
      ) {
        try {
          await saveMediaAssetRecord(storeId, {
            url: data.fbImageUrl,
            label: `${publishProduct.name} (FB)`.slice(0, 120),
            source: 'external_url',
          });
          onMediaChanged?.();
        } catch {
          // Non-fatal
        }
      }

      const succeeded = targetResults.filter((r) => r.ok);
      const failed = targetResults.filter((r) => !r.ok);
      if (failed.length > 0 && succeeded.length > 0) {
        onShowToast(
          `Published to ${succeeded.map((r) => r.label).join(', ')}. Failed: ${failed
            .map((r) => `${r.label} (${r.error || 'error'})`)
            .join('; ')}`
        );
        return;
      }
      if (succeeded.length > 0) {
        onShowToast(`Published ${publishProduct.name} to ${succeeded.map((r) => r.label).join(', ')}!`);
      } else {
        const parts: string[] = [];
        if (data.fbOk) parts.push(`Facebook (${allFbIds.length || 1})`);
        if (data.igOk) parts.push(`Instagram (${allIgIds.length || 1})`);
        onShowToast(`Published ${publishProduct.name} to ${parts.join(' & ')}!`);
      }
      setPublishProduct(null);
    } catch {
      const msg = 'Network error reaching social publishing endpoint.';
      setPublishError(msg);
      onShowToast(msg);
    } finally {
      setPublishingPost(false);
    }
  };

  const openNewProduct = () => {
    if (!isOwner) return;
    setEditingId(undefined);
    setSku('');
    setName('');
    setPrice('25');
    setStock('10');
    setVariantsInput('');
    setColors([]);
    setColorDraft('');
    setColorHexDraft('#2563EB');
    setDescription('');
    setImageUrl('');
    setModalImageBroken(false);
    setFbPostsOpen(false);
    setFbPostsError(null);
    setLinkedPostIdsInput('');
    setActive(true);
    setModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    if (!isOwner) return;
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setPrice(String(p.price));
    setStock(String(p.stock));
    setVariantsInput(p.variants.join(', '));
    setColors(sanitizeColorsList(p.colors));
    setColorDraft('');
    setColorHexDraft('#2563EB');
    setDescription(p.description);
    setImageUrl(p.imageUrl ?? '');
    setModalImageBroken(false);
    setFbPostsOpen(false);
    setFbPostsError(null);
    setLinkedPostIdsInput((p.linkedPostIds ?? []).join(', '));
    setActive(p.active);
    setModalOpen(true);
  };

  const handleTogglePresetColor = (label: string, hex: string) => {
    const key = label.toLowerCase();
    setColors((prev) => {
      const exists = prev.some((c) => parseColorToken(c).label.toLowerCase() === key);
      if (exists) {
        return prev.filter((c) => parseColorToken(c).label.toLowerCase() !== key);
      }
      if (prev.length >= 15) {
        onShowToast('You can add up to 15 colors per product.');
        return prev;
      }
      return [...prev, formatColorToken(label, hex)];
    });
  };

  const handleAddCustomColor = () => {
    const raw = colorDraft.trim();
    if (!raw) return;
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setColors((prev) => {
      let next = [...prev];
      for (const part of parts) {
        if (next.length >= 15) {
          onShowToast('You can add up to 15 colors per product.');
          break;
        }
        const key = part.toLowerCase();
        if (next.some((c) => parseColorToken(c).label.toLowerCase() === key)) {
          continue;
        }
        const token = parts.length === 1 ? formatColorToken(part, colorHexDraft) : formatColorToken(part);
        if (token) next.push(token);
      }
      return sanitizeColorsList(next);
    });
    setColorDraft('');
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const cleanStock = Math.max(0, Math.round(Number(stock) || 0));
    const payload = {
      sku,
      name,
      price: Number(price) || 0,
      stock: cleanStock,
      variants: variantsInput
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
      colors: sanitizeColorsList(colors),
      description,
      imageUrl,
      linkedPostIds: parseLinkedPostIdsInput(linkedPostIdsInput),
      active: cleanStock > 0 ? active : false,
    };
    if (isDemo && onDemoSaveProduct) {
      onDemoSaveProduct(payload, editingId);
      setModalOpen(false);
      onShowToast(editingId ? 'Product updated in Demo catalog.' : 'Product added to Demo catalog.');
      return;
    }
    setSavingProduct(true);
    try {
      await saveProduct(storeId, payload, editingId);
      setModalOpen(false);
      onShowToast(editingId ? 'Product updated.' : 'Product added to catalog.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save product.';
      onShowToast(msg.startsWith('{') ? 'Could not save product due to permissions.' : msg);
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    if (!isOwner) return;
    if (isDemo && onDemoDeleteProduct) {
      onDemoDeleteProduct(p.id);
      onShowToast(`${p.name} removed from Demo catalog.`);
      return;
    }
    await removeProduct(storeId, p.id);
    onShowToast(`${p.name} removed from catalog.`);
  };

  const handleActivateProduct = async (p: Product) => {
    if (!isOwner || p.stock <= 0) return;
    if (isDemo && onDemoStepStock) {
      onDemoStepStock(p.id, p.stock, true);
      onShowToast(`${p.name} is now active for checkout.`);
      return;
    }
    try {
      await setProductActive(storeId, p.id, true);
      onShowToast(`${p.name} is now active for checkout.`);
    } catch {
      onShowToast(`Could not activate ${p.name}. Please try again.`);
    }
  };

  const handleStepStock = (p: Product, delta: number) => {
    if (!isOwner) return;
    const baseStock =
      pendingStockTargetRef.current[p.id] ??
      optimisticStocks[p.id] ??
      Math.max(0, Math.round(Number(p.stock) || 0));
    const nextStock = Math.max(0, Math.min(1000000, baseStock + delta));
    if (nextStock === baseStock) return;
    const nextActive =
      baseStock <= 0 && nextStock > 0
        ? true
        : nextStock <= 0
          ? false
          : Boolean(p.active);

    if (isDemo && onDemoStepStock) {
      onDemoStepStock(p.id, nextStock, nextActive);
      if (baseStock <= 0 && nextStock > 0) {
        onShowToast(`${p.name} restocked (${nextStock}) and set Active.`);
      } else if (nextStock <= 0) {
        onShowToast(`${p.name} marked out of stock.`);
      }
      return;
    }

    pendingStockTargetRef.current[p.id] = nextStock;
    setOptimisticStocks((prev) => ({ ...prev, [p.id]: nextStock }));
    if (stockCommitTimersRef.current[p.id]) {
      window.clearTimeout(stockCommitTimersRef.current[p.id]);
    }
    const productName = p.name;
    const productId = p.id;
    const wasOutOfStock = baseStock <= 0;
    stockCommitTimersRef.current[p.id] = window.setTimeout(async () => {
      const targetStock = pendingStockTargetRef.current[productId];
      delete stockCommitTimersRef.current[productId];
      if (targetStock === undefined) return;
      const targetActive =
        wasOutOfStock && targetStock > 0
          ? true
          : targetStock <= 0
            ? false
            : Boolean(p.active);
      try {
        await adjustProductStock(storeId, productId, targetStock, targetActive);
        if (wasOutOfStock && targetStock > 0) {
          onShowToast(`${productName} restocked (${targetStock}) and set Active.`);
        } else if (targetStock <= 0) {
          onShowToast(`${productName} marked out of stock.`);
        }
      } catch {
        onShowToast(`Could not update stock for ${productName}.`);
      } finally {
        if (pendingStockTargetRef.current[productId] === targetStock) {
          delete pendingStockTargetRef.current[productId];
          setOptimisticStocks((prev) => {
            const next = { ...prev };
            delete next[productId];
            return next;
          });
        }
      }
    }, 260);
  };

  const handleSyncMetaCatalog = async () => {
    if (!isOwner || syncingMetaCatalog) return;
    if (isDemo) {
      onShowToast('Meta Commerce sync is available after signing in with your Meta Page.');
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setSyncingMetaCatalog(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/channels/sync-catalog', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        catalogName?: string;
        products?: Array<{
          sku: string;
          name: string;
          price: number;
          stock: number;
          variants: string[];
          description: string;
          imageUrl?: string;
          active: boolean;
        }>;
        error?: string;
      };

      if (!res.ok || !data.ok || !Array.isArray(data.products)) {
        onShowToast(data.error || 'Could not sync Meta Commerce Catalog.');
        return;
      }

      if (data.products.length === 0) {
        onShowToast(`${data.catalogName || 'Meta Catalog'} has 0 items.`);
        return;
      }

      const { created, updated } = await syncImportedProducts(
        storeId,
        data.products,
        products
      );
      onShowToast(
        `Synced ${data.catalogName || 'Meta Catalog'}: ${created} added, ${updated} updated.`
      );
    } catch {
      onShowToast('Failed to reach Meta Catalog sync endpoint.');
    } finally {
      setSyncingMetaCatalog(false);
    }
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;

    setImportingCsv(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseCatalogCsv(String(reader.result || ''));
        if (parsed.length === 0) {
          onShowToast('No valid product rows found in CSV (expected columns: sku, name, price, stock, variants, description).');
          return;
        }
        const { created, updated } = await syncImportedProducts(storeId, parsed, products);
        onShowToast(`Imported CSV catalog: ${created} added, ${updated} updated.`);
      } finally {
        setImportingCsv(false);
      }
    };
    reader.onerror = () => {
      setImportingCsv(false);
      onShowToast('Could not read the selected CSV file.');
    };
    reader.readAsText(file);
  };

  const catalogCounts = useMemo(() => {
    let activeCount = 0;
    let outOfStockCount = 0;
    let pausedCount = 0;
    for (const p of products) {
      if (p.stock <= 0) {
        outOfStockCount += 1;
      } else if (p.active) {
        activeCount += 1;
      } else {
        pausedCount += 1;
      }
    }
    return {
      all: products.length,
      active: activeCount,
      out_of_stock: outOfStockCount,
      paused: pausedCount,
    };
  }, [products]);

  return (
    <div className="space-y-4">
      {/* Top Storefront & Payment Gateways Strip (Desktop) */}
      <section className="hidden sm:flex bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span className="text-xs font-semibold text-[#0F172A] whitespace-nowrap">
              Public Storefront
            </span>
          </div>
          {isOwner && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
              <span aria-hidden="true">·</span>
              <span className={store.esewaEnabled ? 'text-[#15803D] font-medium' : 'text-[#94A3B8]'}>
                eSewa {store.esewaEnabled ? (store.esewaEnv === 'sandbox' ? '(Test)' : '(On)') : '(Off)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={store.khaltiEnabled ? 'text-[#5C2D91] font-medium' : 'text-[#94A3B8]'}>
                Khalti {store.khaltiEnabled ? (store.khaltiEnv === 'sandbox' ? '(Test)' : '(On)') : '(Off)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-[#1D4ED8] font-medium">QR Prepaid</span>
              <span aria-hidden="true">·</span>
              <span className={store.codEnabled !== false ? 'text-[#334155] font-medium' : 'text-[#94A3B8]'}>
                COD {store.codEnabled !== false ? '(On)' : '(Off)'}
              </span>
              {onOpenPaymentSetup && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenPaymentSetup}
                    className="font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline whitespace-nowrap"
                  >
                    Payment Settings
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyShopLink}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
          >
            {copiedShopLink ? (
              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
            ) : (
              <Link2 className="w-3.5 h-3.5 text-[#475569]" />
            )}
            <span>{copiedShopLink ? 'Shop Link Copied' : 'Copy Shop Link'}</span>
          </button>
          <a
            href={shopStorefrontUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap"
          >
            <span>Open Storefront</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </section>

      {/* Product Catalog Table & Mobile Cards */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E8F0] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-baseline gap-2.5 flex-wrap">
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Product Catalog
                </h2>
                {products.length > 0 && (
                  <span className="text-xs text-[#64748B] tabular-nums">
                    {catalogCounts.all} {catalogCounts.all === 1 ? 'item' : 'items'}
                    <span aria-hidden="true"> · </span>
                    {catalogCounts.active} active
                    {catalogCounts.out_of_stock > 0 && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-[#DC2626] font-medium">
                          {catalogCounts.out_of_stock} out of stock
                        </span>
                      </>
                    )}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                {isOwner
                  ? 'Live prices and stock feed AI replies and hosted product checkout links.'
                  : 'Read-only catalog reference. Stock deducts automatically when orders are confirmed.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isOwner && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSyncMetaCatalog()}
                    disabled={syncingMetaCatalog}
                    className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingMetaCatalog ? 'animate-spin' : ''}`} />
                    <span>{syncingMetaCatalog ? 'Syncing...' : 'Sync Meta'}</span>
                  </button>

                  <label className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer transition-colors whitespace-nowrap">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#475569]" />
                    <span>{importingCsv ? 'Importing...' : 'Import CSV'}</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleImportCsv}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={openNewProduct}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Product</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setMobileToolsOpen(true)}
                className="sm:hidden inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#475569]" />
                <span>Shop &amp; Tools</span>
              </button>
            </div>
          </div>

          {products.length > 0 && (
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-0.5">
              <div className="relative flex-1 md:max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU, product name, or variant..."
                  aria-label="Search catalog products"
                  className="w-full min-h-[44px] sm:min-h-[38px] pl-9 pr-9 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-md text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                role="tablist"
                aria-label="Filter catalog products by status"
                className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto"
              >
                {(
                  [
                    { id: 'all', label: 'All', count: catalogCounts.all },
                    { id: 'active', label: 'Active', count: catalogCounts.active },
                    { id: 'out_of_stock', label: 'Out of stock', count: catalogCounts.out_of_stock },
                    { id: 'paused', label: 'Paused', count: catalogCounts.paused },
                  ] as const
                ).map((tab) => {
                  const selected = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setStatusFilter(tab.id)}
                      className={`min-h-[34px] sm:min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                        selected
                          ? 'bg-white text-[#0F172A] shadow-sm'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono tabular-nums text-[11px] opacity-75">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {(() => {
          const q = searchQuery.trim().toLowerCase();
          const filteredProducts = products.filter((p) => {
            if (statusFilter === 'active' && !(p.stock > 0 && p.active)) return false;
            if (statusFilter === 'out_of_stock' && p.stock > 0) return false;
            if (statusFilter === 'paused' && !(p.stock > 0 && !p.active)) return false;
            if (!q) return true;
            return (
              p.name.toLowerCase().includes(q) ||
              p.sku.toLowerCase().includes(q) ||
              p.variants.some((v) => v.toLowerCase().includes(q)) ||
              (p.colors ?? []).some((c) => parseColorToken(c).label.toLowerCase().includes(q))
            );
          });

          if (products.length === 0) {
            return (
              <div className="p-10 text-center space-y-3">
                <p className="text-xs text-[#64748B]">
                  {isOwner
                    ? 'Your catalog is empty. Add products manually, import a CSV (sku,name,price,stock,variants,description), or sync from your connected Meta Catalog.'
                    : 'No products have been added by the shop owner yet.'}
                </p>
                {isOwner && (
                  <button
                    type="button"
                    onClick={openNewProduct}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium"
                  >
                    Add First Product
                  </button>
                )}
              </div>
            );
          }

          if (filteredProducts.length === 0) {
            return (
              <div className="p-8 text-center space-y-2.5">
                <p className="text-xs text-[#64748B]">
                  {searchQuery.trim()
                    ? `No products match "${searchQuery.trim()}".`
                    : 'No products in this status filter.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                  className="text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  Show all products
                </button>
              </div>
            );
          }

          return (
            <>
              {/* Mobile Product Cards */}
              <div className="md:hidden divide-y divide-[#E2E8F0]">
                {filteredProducts.map((p) => {
                  const effStock = getEffectiveStock(p);
                  return (
                  <div key={p.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      {p.imageUrl && !brokenImgIds[p.id] ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenImgIds((prev) => ({ ...prev, [p.id]: true }))
                          }
                          className="w-14 h-14 rounded-lg object-cover border border-[#E2E8F0] shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center text-[#94A3B8] shrink-0">
                          <ImageIcon className="w-5 h-5" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-sm text-[#0F172A] leading-snug">
                            {p.name}
                          </div>
                          <div className="font-mono tabular-nums font-bold text-sm text-[#0F172A] shrink-0">
                            {formatMoney(p.price, store.currency)}
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B] mt-0.5 truncate">
                          {p.sku}
                          {p.linkedPostIds && p.linkedPostIds.length > 0
                            ? ` · ${p.linkedPostIds.length} post${p.linkedPostIds.length === 1 ? '' : 's'}`
                            : ''}
                          {' · '}
                          {p.variants.length > 0 ? p.variants.join(', ') : 'Standard'}
                        </div>
                        {p.colors && p.colors.length > 0 && (
                          <div
                            className="mt-1.5 flex items-center gap-1.5 flex-wrap"
                            aria-label={`Available colors: ${formatColorLabels(p.colors)}`}
                          >
                            {p.colors.slice(0, 6).map((token) => {
                              const c = parseColorToken(token);
                              return (
                                <span
                                  key={token}
                                  title={c.label}
                                  className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                                  style={{ backgroundColor: c.hex }}
                                />
                              );
                            })}
                            {p.colors.length > 6 && (
                              <span className="text-[10px] font-mono text-[#64748B]">
                                +{p.colors.length - 6}
                              </span>
                            )}
                            <span className="text-[10px] text-[#64748B]">
                              {p.colors.length} {p.colors.length === 1 ? 'color' : 'colors'}
                            </span>
                          </div>
                        )}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          {isOwner ? (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-[#64748B]">Stock</span>
                              <button
                                type="button"
                                aria-label={`Decrease stock for ${p.name}`}
                                disabled={effStock <= 0}
                                onClick={() => handleStepStock(p, -1)}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-40"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span
                                className={`min-w-[28px] text-center font-mono tabular-nums font-semibold ${
                                  effStock === 0
                                    ? 'text-[#DC2626]'
                                    : effStock <= 5
                                      ? 'text-[#D97706]'
                                      : 'text-[#0F172A]'
                                }`}
                              >
                                {effStock}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase stock for ${p.name}`}
                                onClick={() => handleStepStock(p, 1)}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9]"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                effStock === 0 ? 'text-[#DC2626]' : 'text-[#334155]'
                              }`}
                            >
                              Stock: {effStock}
                            </span>
                          )}
                          {effStock <= 0 ? (
                            <span className="font-semibold text-[#DC2626]">Out of stock</span>
                          ) : p.active ? (
                            <span
                              className={`font-semibold ${
                                effStock <= 5 ? 'text-[#D97706]' : 'text-[#16A34A]'
                              }`}
                            >
                              {effStock <= 5 ? `Low stock (${effStock})` : 'Active'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-2 font-semibold text-[#D97706]">
                              <span>Paused</span>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => void handleActivateProduct(p)}
                                  className="text-xs font-semibold text-[#2563EB] underline underline-offset-2 hover:text-[#1D4ED8]"
                                >
                                  Activate
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopyProductPitch(p)}
                        className="flex-1 min-h-[44px] px-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-xs font-semibold text-[#1D4ED8] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        {copiedPitchId === p.id ? (
                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedPitchId === p.id ? 'Pitch Copied' : 'Copy Pitch'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const url = buildProductCheckoutUrl({
                            origin: typeof window !== 'undefined' ? window.location.origin : '',
                            storeId,
                            productId: p.id,
                          });
                          if (isOwner) void syncPublicStorefront(storeId, store);
                          void navigator.clipboard.writeText(url);
                          setCopiedLinkId(p.id);
                          onShowToast(`Copied checkout link for ${p.name}`);
                          window.setTimeout(() => {
                            setCopiedLinkId((prev) => (prev === p.id ? null : prev));
                          }, 1800);
                        }}
                        className="min-h-[44px] px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        {copiedLinkId === p.id ? (
                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5 text-[#475569]" />
                        )}
                        <span>{copiedLinkId === p.id ? 'Copied' : 'Link'}</span>
                      </button>

                      {isOwner ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openPublishModal(p)}
                            className="min-h-[44px] px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#2563EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>Post</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setMobileActionProduct(p)}
                            aria-label={`More actions for ${p.name}`}
                            className="min-h-[44px] min-w-[44px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] inline-flex items-center justify-center hover:bg-[#F1F5F9]"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        </>
                      ) : (
                        <a
                          href={buildProductCheckoutUrl({
                            origin: typeof window !== 'undefined' ? window.location.origin : '',
                            storeId,
                            productId: p.id,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-4 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>View</span>
                        </a>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                      <th className="py-2.5 px-4">Product</th>
                      <th className="py-2.5 px-4">Variants</th>
                      <th className="py-2.5 px-4 text-right">Price</th>
                      <th className="py-2.5 px-4 text-right">Stock</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {filteredProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            {p.imageUrl && !brokenImgIds[p.id] ? (
                              <img
                                src={p.imageUrl}
                                alt={p.name}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenImgIds((prev) => ({ ...prev, [p.id]: true }))
                                }
                                className="w-9 h-9 rounded-md object-cover border border-[#E2E8F0] shrink-0"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center text-[#94A3B8] shrink-0">
                                <ImageIcon className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A]">{p.name}</div>
                              <div className="text-[11px] font-mono text-[#64748B]">
                                {p.sku}
                                {p.linkedPostIds && p.linkedPostIds.length > 0
                                  ? ` · ${p.linkedPostIds.length} linked post${p.linkedPostIds.length === 1 ? '' : 's'}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#475569] max-w-[210px]">
                          <div className="truncate">
                            {p.variants.length > 0 ? p.variants.join(', ') : 'Standard'}
                          </div>
                          {p.colors && p.colors.length > 0 && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              {p.colors.slice(0, 6).map((token) => {
                                const c = parseColorToken(token);
                                return (
                                  <span
                                    key={token}
                                    title={c.label}
                                    aria-label={c.label}
                                    className="group/swatch relative inline-flex items-center justify-center w-4 h-4 rounded-full border border-[#CBD5E1] ring-1 ring-black/5 shrink-0 cursor-default transition-transform hover:scale-110"
                                    style={{ backgroundColor: c.hex }}
                                  >
                                    <span className="pointer-events-none opacity-0 group-hover/swatch:opacity-100 transition-opacity duration-100 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-20 px-2 py-0.5 rounded bg-[#0F172A] text-white text-[10px] font-medium whitespace-nowrap shadow-sm">
                                      {c.label}
                                    </span>
                                  </span>
                                );
                              })}
                              {p.colors.length > 6 && (
                                <span
                                  title={formatColorLabels(p.colors.slice(6))}
                                  className="text-[10px] font-mono text-[#64748B]"
                                >
                                  +{p.colors.length - 6}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                          {formatMoney(p.price, store.currency)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {(() => {
                            const effStock = getEffectiveStock(p);
                            return isOwner ? (
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease stock for ${p.name}`}
                                  disabled={effStock <= 0}
                                  onClick={() => handleStepStock(p, -1)}
                                  className="w-6 h-6 inline-flex items-center justify-center rounded border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-40"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span
                                  className={`min-w-[26px] text-center font-mono tabular-nums font-semibold ${
                                    effStock === 0
                                      ? 'text-[#DC2626]'
                                      : effStock <= 5
                                        ? 'text-[#D97706]'
                                        : 'text-[#0F172A]'
                                  }`}
                                >
                                  {effStock}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Increase stock for ${p.name}`}
                                  onClick={() => handleStepStock(p, 1)}
                                  className="w-6 h-6 inline-flex items-center justify-center rounded border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`font-mono tabular-nums font-medium ${
                                  effStock === 0 ? 'text-[#DC2626]' : 'text-[#0F172A]'
                                }`}
                              >
                                {effStock}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {getEffectiveStock(p) <= 0 ? (
                            <span className="font-semibold text-[#DC2626]">Out of stock</span>
                          ) : p.active ? (
                            <span className="font-semibold text-[#16A34A]">Active</span>
                          ) : (
                            <span className="inline-flex items-center gap-2 font-semibold text-[#D97706]">
                              <span>Paused</span>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => void handleActivateProduct(p)}
                                  className="text-[11px] font-semibold text-[#2563EB] underline underline-offset-2 hover:text-[#1D4ED8]"
                                >
                                  Activate
                                </button>
                              )}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyProductPitch(p)}
                              title="Copy product pitch with price, options & checkout link"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                            >
                              {copiedPitchId === p.id ? (
                                <Check className="w-3 h-3 text-[#16A34A]" />
                              ) : (
                                <Copy className="w-3 h-3 text-[#475569]" />
                              )}
                              <span>{copiedPitchId === p.id ? 'Copied' : 'Pitch'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const url = buildProductCheckoutUrl({
                                  origin: typeof window !== 'undefined' ? window.location.origin : '',
                                  storeId,
                                  productId: p.id,
                                });
                                if (isOwner) void syncPublicStorefront(storeId, store);
                                void navigator.clipboard.writeText(url);
                                setCopiedLinkId(p.id);
                                onShowToast(`Copied checkout link for ${p.name}`);
                                window.setTimeout(() => {
                                  setCopiedLinkId((prev) => (prev === p.id ? null : prev));
                                }, 1800);
                              }}
                              title="Copy hosted single-product checkout link"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                            >
                              {copiedLinkId === p.id ? (
                                <Check className="w-3 h-3 text-[#16A34A]" />
                              ) : (
                                <Link2 className="w-3 h-3" />
                              )}
                              <span>{copiedLinkId === p.id ? 'Copied' : 'Copy Link'}</span>
                            </button>
                            <a
                              href={buildProductCheckoutUrl({
                                origin: typeof window !== 'undefined' ? window.location.origin : '',
                                storeId,
                                productId: p.id,
                              })}
                              onClick={() => {
                                if (isOwner) void syncPublicStorefront(storeId, store);
                              }}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open hosted product checkout page"
                              aria-label={`Open checkout page for ${p.name}`}
                              className="p-1.5 rounded border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            {isOwner && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openPublishModal(p)}
                                  title="Publish to Facebook Page / Instagram"
                                  aria-label={`Publish ${p.name} to social`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#2563EB] hover:bg-[#EFF6FF]"
                                >
                                  <Share2 className="w-3 h-3" />
                                  <span>Post</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditProduct(p)}
                                  aria-label={`Edit ${p.name}`}
                                  className="p-1.5 rounded border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteProduct(p)}
                                  aria-label={`Delete ${p.name}`}
                                  title="Delete product"
                                  className="p-1.5 rounded border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#DC2626]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        })()}
      </section>

      {/* Mobile Catalog Tools Sheet */}
      <ResponsiveSheet
        open={mobileToolsOpen}
        onClose={() => setMobileToolsOpen(false)}
        title="Catalog Tools & Storefront"
        subtitle="Sync inventory, share shop links, and check payment gateways"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3">
          {isOwner && (
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileToolsOpen(false);
                  void handleSyncMetaCatalog();
                }}
                disabled={syncingMetaCatalog}
                className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] flex items-center justify-between gap-3 disabled:opacity-50"
              >
                <span className="inline-flex items-center gap-2.5">
                  <RefreshCw className={`w-4 h-4 text-[#2563EB] ${syncingMetaCatalog ? 'animate-spin' : ''}`} />
                  <span>{syncingMetaCatalog ? 'Syncing Meta Catalog...' : 'Sync Meta Catalog'}</span>
                </span>
                <span className="text-[11px] font-normal text-[#64748B]">Auto-import</span>
              </button>

              <label className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] flex items-center justify-between gap-3 cursor-pointer">
                <span className="inline-flex items-center gap-2.5">
                  <FileSpreadsheet className="w-4 h-4 text-[#475569]" />
                  <span>{importingCsv ? 'Importing CSV...' : 'Import Products CSV'}</span>
                </span>
                <span className="text-[11px] font-normal text-[#64748B]">sku, name, price, stock</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    handleImportCsv(e);
                    setMobileToolsOpen(false);
                  }}
                  className="hidden"
                />
              </label>
            </div>
          )}

          <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
            <button
              type="button"
              onClick={() => {
                handleCopyShopLink();
                setMobileToolsOpen(false);
              }}
              className="w-full min-h-[48px] px-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] text-xs font-semibold text-[#1D4ED8] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2.5">
                {copiedShopLink ? (
                  <Check className="w-4 h-4 text-[#16A34A]" />
                ) : (
                  <Store className="w-4 h-4" />
                )}
                <span>{copiedShopLink ? 'Shop Link Copied' : 'Copy Public Shop Link'}</span>
              </span>
              <span className="text-[11px] font-normal text-[#2563EB]">Share in bio</span>
            </button>

            <a
              href={shopStorefrontUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2.5">
                <ExternalLink className="w-4 h-4 text-[#475569]" />
                <span>Open Public Shop Preview</span>
              </span>
              <span className="text-[11px] font-normal text-[#64748B]">New tab</span>
            </a>
          </div>

          {isOwner && (
            <div className="pt-2 border-t border-[#E2E8F0] space-y-2 text-xs">
              <div className="font-semibold text-[#0F172A]">Active Checkout Payments</div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[#475569]">
                <span className={store.esewaEnabled ? 'text-[#15803D] font-medium' : 'text-[#94A3B8]'}>
                  eSewa {store.esewaEnabled ? (store.esewaEnv === 'sandbox' ? '(Test)' : '(Live)') : '(Off)'}
                </span>
                <span>·</span>
                <span className={store.khaltiEnabled ? 'text-[#5C2D91] font-medium' : 'text-[#94A3B8]'}>
                  Khalti {store.khaltiEnabled ? (store.khaltiEnv === 'sandbox' ? '(Test)' : '(Live)') : '(Off)'}
                </span>
                <span>·</span>
                <span className="text-[#1D4ED8] font-medium">QR Prepaid</span>
                <span>·</span>
                <span className={store.codEnabled !== false ? 'text-[#334155] font-medium' : 'text-[#94A3B8]'}>
                  COD {store.codEnabled !== false ? '(On)' : '(Off)'}
                </span>
              </div>
              {onOpenPaymentSetup && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileToolsOpen(false);
                    onOpenPaymentSetup();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
                >
                  {store.khaltiEnabled ? 'Manage Payments' : 'Enable Khalti / Payments'}
                </button>
              )}
            </div>
          )}
        </div>
      </ResponsiveSheet>

      {/* Mobile Per-Product Actions Sheet */}
      <ResponsiveSheet
        open={Boolean(mobileActionProduct)}
        onClose={() => setMobileActionProduct(null)}
        title={mobileActionProduct?.name || 'Product Actions'}
        subtitle={
          mobileActionProduct
            ? `${mobileActionProduct.sku} · ${formatMoney(mobileActionProduct.price, store.currency)}`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        {mobileActionProduct && (
          <div className="space-y-2">
            <a
              href={buildProductCheckoutUrl({
                origin: typeof window !== 'undefined' ? window.location.origin : '',
                storeId,
                productId: mobileActionProduct.id,
              })}
              onClick={() => {
                if (isOwner) void syncPublicStorefront(storeId, store);
                setMobileActionProduct(null);
              }}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2.5">
                <ExternalLink className="w-4 h-4 text-[#475569]" />
                <span>Preview Checkout Page</span>
              </span>
              <span className="text-[11px] font-normal text-[#64748B]">Hosted link</span>
            </a>

            <button
              type="button"
              onClick={() => {
                const target = mobileActionProduct;
                setMobileActionProduct(null);
                void handleShareProduct(target);
              }}
              className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2.5">
                <Copy className="w-4 h-4 text-[#2563EB]" />
                <span>Share Pitch &amp; Checkout Link</span>
              </span>
              <span className="text-[11px] font-normal text-[#64748B]">DM / WhatsApp</span>
            </button>

            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = mobileActionProduct;
                    setMobileActionProduct(null);
                    openPublishModal(target);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#2563EB] flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Share2 className="w-4 h-4" />
                    <span>Publish to Facebook / Instagram</span>
                  </span>
                  <span className="text-[11px] font-normal text-[#64748B]">Social post</span>
                </button>

                {!mobileActionProduct.active && mobileActionProduct.stock > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = mobileActionProduct;
                      setMobileActionProduct(null);
                      void handleActivateProduct(target);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-semibold text-[#15803D] flex items-center justify-between"
                  >
                    <span>Activate Product for Checkout</span>
                    <span className="text-[11px] font-normal">Stock: {mobileActionProduct.stock}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = mobileActionProduct;
                    setMobileActionProduct(null);
                    openEditProduct(target);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] flex items-center gap-2.5"
                >
                  <Edit3 className="w-4 h-4 text-[#475569]" />
                  <span>Edit Product Details</span>
                </button>

                <div className="pt-2 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => {
                      const target = mobileActionProduct;
                      setMobileActionProduct(null);
                      setConfirmDeleteProduct(target);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#DC2626] flex items-center gap-2.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Product</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </ResponsiveSheet>

      {/* Product Add/Edit Sheet */}
      <ResponsiveSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Product' : 'Add Catalog Product'}
        subtitle="Live prices & stock power AI replies and hosted checkout links"
        onSubmit={handleSaveProduct}
        maxWidthClass="max-w-lg"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingProduct}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {savingProduct ? 'Saving...' : 'Save Product'}
            </button>
          </div>
        }
      >
        <div className="space-y-3.5 text-xs">
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium text-[#475569] mb-1">SKU</label>
              <input
                type="text"
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="SKU-101"
                className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
              />
            </div>
            <div className="col-span-2">
              <label className="block font-medium text-[#475569] mb-1">Product Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Canvas Tote Bag"
                className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium text-[#475569] mb-1">
                Price ({store.currency})
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#475569] mb-1">Stock Qty</label>
              <input
                type="number"
                min={0}
                required
                value={stock}
                onChange={(e) => {
                  const nextRaw = e.target.value;
                  const prevQty = Number(stock) || 0;
                  const nextQty = Math.max(0, Math.round(Number(nextRaw) || 0));
                  setStock(nextRaw);
                  if (prevQty <= 0 && nextQty > 0) {
                    setActive(true);
                  } else if (nextQty <= 0) {
                    setActive(false);
                  }
                }}
                className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-[#475569] mb-1">
              Sizes / Other Options (comma-separated)
            </label>
            <input
              type="text"
              value={variantsInput}
              onChange={(e) => setVariantsInput(e.target.value)}
              placeholder="S, M, L, XL"
              className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="font-medium text-[#475569]">Available Colors (optional)</label>
              <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                {colors.length}/15
              </span>
            </div>

            {colors.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {colors.map((token) => {
                  const parsed = parseColorToken(token);
                  return (
                    <span
                      key={token}
                      className="inline-flex items-center gap-1.5 min-h-[30px] pl-2 pr-1 py-0.5 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#0F172A]"
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-[#CBD5E1] shrink-0"
                        style={{ backgroundColor: parsed.hex }}
                      />
                      <span>{parsed.label}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setColors((prev) => prev.filter((item) => item !== token))
                        }
                        aria-label={`Remove ${parsed.label}`}
                        className="w-5 h-5 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
              {COLOR_PRESETS.slice(0, 18).map((preset) => {
                const selected = colors.some(
                  (c) => parseColorToken(c).label.toLowerCase() === preset.label.toLowerCase()
                );
                const light = isLightSwatchHex(preset.hex);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleTogglePresetColor(preset.label, preset.hex)}
                    className={`inline-flex items-center gap-1.5 min-h-[30px] px-2 py-0.5 rounded-md border text-[11px] transition-colors ${
                      selected
                        ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                        : 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#94A3B8]'
                    }`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 border ${
                        light ? 'border-[#CBD5E1]' : 'border-black/10'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={colorHexDraft}
                onChange={(e) => setColorHexDraft(e.target.value)}
                aria-label="Pick custom color shade"
                className="w-9 h-9 sm:w-9 sm:h-9 p-0.5 rounded-lg border border-[#E2E8F0] bg-white cursor-pointer shrink-0"
              />
              <input
                type="text"
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomColor();
                  }
                }}
                placeholder="Custom color name (e.g. Terracotta, Dust Rose)"
                className="flex-1 min-h-[40px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
              <button
                type="button"
                onClick={handleAddCustomColor}
                disabled={!colorDraft.trim() || colors.length >= 15}
                className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-40 whitespace-nowrap"
              >
                Add
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-medium text-[#475569]">Product Photo (optional)</label>
              <div className="flex items-center gap-1.5">
                {!isDemo && store.metaPageId && (
                  <button
                    type="button"
                    onClick={() => void handleToggleFbPostPicker()}
                    className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                      fbPostsOpen
                        ? 'border-[#1877F2] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <Facebook className="w-3.5 h-3.5 text-[#1877F2]" />
                    <span>Pick from FB Page</span>
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{uploadingModalImage ? 'Uploading...' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={uploadingModalImage}
                    onChange={(e) => void handleUploadModalImage(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => {
                setImageUrl(e.target.value);
                setModalImageBroken(false);
              }}
              placeholder="Paste image URL or pick from Facebook Page posts below"
              className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
            />
            {imageUrl.trim().startsWith('http') &&
              (modalImageBroken ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E]">
                  <span>This image link is no longer reachable. Pick from FB Page or upload a new photo.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setImageUrl('');
                      setModalImageBroken(false);
                    }}
                    className="font-semibold text-[#B45309] hover:underline shrink-0"
                  >
                    Clear
                  </button>
                </div>
              ) : (
                <img
                  src={imageUrl.trim()}
                  alt="Product photo preview"
                  referrerPolicy="no-referrer"
                  onError={() => setModalImageBroken(true)}
                  className="w-14 h-14 rounded-lg object-cover border border-[#E2E8F0]"
                />
              ))}

            {fbPostsOpen && (
              <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#334155]">
                    Facebook Page Post Photos
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFbPagePosts([]);
                      setFbPostsError(null);
                      setLoadingFbPosts(true);
                      void fetchConnectedFacebookPagePosts(storeId)
                        .then((posts) => {
                          setFbPagePosts(posts);
                          if (posts.length === 0) {
                            setFbPostsError('No Facebook Page photo posts found yet.');
                          }
                        })
                        .catch((err: unknown) => {
                          setFbPostsError(
                            err instanceof Error
                              ? err.message
                              : 'Could not refresh Facebook Page posts.'
                          );
                        })
                        .finally(() => setLoadingFbPosts(false));
                    }}
                    disabled={loadingFbPosts}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingFbPosts ? 'animate-spin' : ''}`} />
                    <span>{loadingFbPosts ? 'Loading...' : 'Refresh'}</span>
                  </button>
                </div>
                {fbPostsError && (
                  <p className="text-[11px] text-[#B45309]">{fbPostsError}</p>
                )}
                {!loadingFbPosts && fbPagePosts.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {fbPagePosts.map((post) => {
                      const selected = imageUrl.trim() === post.imageUrl;
                      return (
                        <button
                          key={post.id}
                          type="button"
                          onClick={() => handleSelectFbPostPhoto(post)}
                          title={post.message || `${post.pageName} post`}
                          className={`relative w-14 h-14 rounded-md overflow-hidden border shrink-0 transition-all ${
                            selected
                              ? 'border-[#1877F2] ring-2 ring-[#1877F2]/30'
                              : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                          }`}
                        >
                          <img
                            src={post.imageUrl}
                            alt={post.message || post.pageName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {validMediaAssets.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <div className="text-[11px] font-medium text-[#64748B]">
                  Reuse Saved Photos ({validMediaAssets.length})
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {validMediaAssets.slice(0, 12).map((asset) => {
                    const selected = imageUrl.trim() === asset.url;
                    return (
                      <div key={asset.id} className="relative shrink-0 group">
                        <button
                          type="button"
                          onClick={() => {
                            setImageUrl(asset.url);
                            setModalImageBroken(false);
                          }}
                          title={asset.label}
                          className={`w-12 h-12 rounded-md overflow-hidden border transition-all ${
                            selected
                              ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                              : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                          }`}
                        >
                          <img
                            src={asset.url}
                            alt={asset.label}
                            referrerPolicy="no-referrer"
                            onError={() => handleMediaAssetError(asset)}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteMediaAsset(asset)}
                            aria-label={`Remove ${asset.label}`}
                            className="hidden group-hover:flex absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#0F172A] text-white items-center justify-center text-[10px]"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <CollapsibleSection
            title="Description & Linked Social Posts"
            summary="Optional details for AI replies and post comment auto-matching"
            defaultOpen={Boolean(description.trim() || linkedPostIdsInput.trim())}
          >
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Material, sizing, or care details for AI replies & social posts..."
                  className="w-full px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] resize-none"
                />
              </div>

              <div>
                <label className="block font-medium text-[#475569] mb-1">
                  Linked FB / IG Post IDs or URLs (optional)
                </label>
                <textarea
                  rows={2}
                  value={linkedPostIdsInput}
                  onChange={(e) => setLinkedPostIdsInput(e.target.value)}
                  placeholder="Auto-added when publishing from Catalog, or paste FB/IG post links or IDs (comma separated)..."
                  className="w-full px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#0F172A] resize-none"
                />
                <p className="mt-1 text-[10px] text-[#64748B]">
                  Comments on linked posts automatically match this SKU &amp; extract requested colors/options.
                </p>
              </div>
            </div>
          </CollapsibleSection>

          <div className="pt-1 space-y-1">
            <label className="flex items-center gap-2.5 min-h-[36px] text-xs text-[#0F172A] cursor-pointer">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              <span>Active and available for sale</span>
            </label>
            {Math.max(0, Math.round(Number(stock) || 0)) <= 0 ? (
              <p className="text-[11px] text-[#DC2626] pl-6">
                Stock is 0 — checkout will show this product as out of stock until restocked.
              </p>
            ) : !active ? (
              <p className="text-[11px] text-[#D97706] pl-6">
                Unchecked — checkout will show this product as paused and block orders.
              </p>
            ) : null}
          </div>
        </div>
      </ResponsiveSheet>

      {/* Social Post Composer Sheet */}
      <ResponsiveSheet
        open={Boolean(publishProduct)}
        onClose={() => setPublishProduct(null)}
        title="Publish Product Post"
        subtitle={
          publishProduct
            ? `${publishProduct.name} · ${formatMoney(publishProduct.price, store.currency)}`
            : undefined
        }
        onSubmit={handlePublishSubmit}
        maxWidthClass="max-w-lg"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setPublishProduct(null)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={publishingPost || selectedDestinationCount === 0}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>
                {publishingPost
                  ? 'Publishing...'
                  : selectedDestinationCount > 0
                    ? `Publish to ${selectedDestinationCount}`
                    : 'Select Destination'}
              </span>
            </button>
          </div>
        }
      >
        {publishProduct && (
          <div className="space-y-3.5 text-xs">
            {(() => {
              const serverConnected = Boolean(publishMetaStatus?.connectedStorePage);
              if (serverConnected) return null;
              const pendingPages =
                publishMetaStatus?.sessionConnected &&
                publishMetaStatus.availablePages.length > 0
                  ? publishMetaStatus.availablePages
                  : [];

              if (pendingPages.length > 0) {
                return (
                  <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] text-[#1E3A8A] space-y-2">
                    <div className="font-semibold">
                      Facebook logged in with {pendingPages.length} Pages — choose which Page to connect to finish setup:
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={publishSelectedPageId}
                        onChange={(e) => setPublishSelectedPageId(e.target.value)}
                        aria-label="Choose Facebook Page to connect"
                        className="flex-1 min-w-[180px] min-h-[36px] px-2.5 py-1 rounded-lg bg-white border border-[#BFDBFE] text-xs text-[#0F172A]"
                      >
                        {pendingPages.map((pg) => (
                          <option key={pg.pageId} value={pg.pageId}>
                            {pg.pageName}
                            {pg.igUsername ? ` · IG ${pg.igUsername}` : ' · No IG linked'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleBindPublishPage()}
                        disabled={bindingPublishPage || !publishSelectedPageId}
                        className="min-h-[36px] px-3 py-1 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                      >
                        {bindingPublishPage ? 'Connecting...' : 'Use Selected Page'}
                      </button>
                    </div>
                  </div>
                );
              }

              if (store.metaPageId && publishMetaStatus && !publishMetaStatus.connectedStorePage) {
                return (
                  <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{store.metaPageName || 'Your Facebook Page'}</strong> token is inactive on this server. Reconnect your Page before publishing.
                    </span>
                    {onOpenChannelSetup && (
                      <button
                        type="button"
                        onClick={() => {
                          setPublishProduct(null);
                          onOpenChannelSetup();
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] whitespace-nowrap"
                      >
                        Connect / Reconnect Page
                      </button>
                    )}
                  </div>
                );
              }

              if (!store.metaPageId && onOpenChannelSetup) {
                return (
                  <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      No Facebook Page is connected to this store yet.
                      {publishMetaStatus?.lastDiagnostic?.detail
                        ? ` (${publishMetaStatus.lastDiagnostic.detail})`
                        : ' Connect your Page in Store Settings → Social Channels first.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPublishProduct(null);
                        onOpenChannelSetup();
                      }}
                      className="px-2.5 py-1 rounded-md bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] whitespace-nowrap"
                    >
                      Connect / Reconnect Page
                    </button>
                  </div>
                );
              }

              return null;
            })()}
            {(() => {
              const { fbPages, igAccounts } = connectedDestinations;
              const totalCount = fbPages.length + igAccounts.length;
              const toggleFbPage = (pageId: string) => {
                setPublishError(null);
                setSelectedFbPageIds((prev) =>
                  prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
                );
              };
              const toggleIgAccount = (key: string) => {
                setPublishError(null);
                setSelectedIgTargets((prev) =>
                  prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]
                );
              };
              const selectAllDestinations = () => {
                setPublishError(null);
                setSelectedFbPageIds(fbPages.map((pg) => pg.pageId).filter(Boolean));
                setSelectedIgTargets(igAccounts.map((ig) => ig.key));
              };
              const clearAllDestinations = () => {
                setSelectedFbPageIds([]);
                setSelectedIgTargets([]);
              };

              if (totalCount === 0) {
                return null;
              }

              return (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-[#475569]">
                      Publish Destinations
                      <span className="ml-2 font-mono tabular-nums text-[11px] text-[#64748B]">
                        {selectedDestinationCount} of {totalCount} selected
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={selectAllDestinations}
                        className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                      >
                        Select all
                      </button>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <button
                        type="button"
                        onClick={clearAllDestinations}
                        className="font-medium text-[#64748B] hover:text-[#0F172A] hover:underline whitespace-nowrap"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#F1F5F9] overflow-hidden bg-white">
                    {fbPages.length > 0 && (
                      <div>
                        <div className="px-3 py-1.5 bg-[#F8FAFC] text-[10px] font-semibold uppercase tracking-wide text-[#64748B] flex items-center gap-1.5">
                          <Facebook className="w-3 h-3 text-[#2563EB]" />
                          <span>Facebook Pages</span>
                        </div>
                        <div className="divide-y divide-[#F1F5F9]">
                          {fbPages.map((pg) => {
                            const checked = selectedFbPageIds.includes(pg.pageId);
                            const result = publishResults.find(
                              (r) => r.channel === 'facebook' && r.pageId === pg.pageId
                            );
                            return (
                              <label
                                key={`fb-${pg.pageId}`}
                                className={`px-3 py-2 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                  checked ? 'bg-[#EFF6FF]/40' : 'hover:bg-[#F8FAFC]'
                                }`}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleFbPage(pg.pageId)}
                                    className="w-4 h-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB] shrink-0"
                                  />
                                  <span className="text-xs font-medium text-[#0F172A] truncate">
                                    {pg.pageName}
                                  </span>
                                </span>
                                {result ? (
                                  <span
                                    className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                      result.ok ? 'text-[#16A34A]' : 'text-[#DC2626]'
                                    }`}
                                    title={result.error || undefined}
                                  >
                                    {result.ok ? 'Posted' : 'Failed'}
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-mono tabular-nums text-[#94A3B8] shrink-0 hidden sm:inline">
                                    {pg.pageId}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {igAccounts.length > 0 && (
                      <div>
                        <div className="px-3 py-1.5 bg-[#F8FAFC] text-[10px] font-semibold uppercase tracking-wide text-[#64748B] flex items-center gap-1.5">
                          <Instagram className="w-3 h-3 text-[#DB2777]" />
                          <span>Instagram Accounts</span>
                        </div>
                        <div className="divide-y divide-[#F1F5F9]">
                          {igAccounts.map((ig) => {
                            const checked = selectedIgTargets.includes(ig.key);
                            const result = publishResults.find(
                              (r) =>
                                r.channel === 'instagram' &&
                                (r.label.toLowerCase() === ig.handle.toLowerCase() ||
                                  r.pageId === ig.pageId)
                            );
                            return (
                              <label
                                key={`ig-${ig.key}`}
                                className={`px-3 py-2 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                  checked ? 'bg-[#FDF2F8]/50' : 'hover:bg-[#F8FAFC]'
                                }`}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleIgAccount(ig.key)}
                                    className="w-4 h-4 rounded border-[#CBD5E1] text-[#DB2777] focus:ring-[#DB2777] shrink-0"
                                  />
                                  <span className="text-xs font-medium text-[#0F172A] truncate">
                                    {ig.handle}
                                  </span>
                                  <span className="text-[11px] text-[#64748B] truncate hidden sm:inline">
                                    · {ig.pageName}
                                  </span>
                                </span>
                                {result && (
                                  <span
                                    className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                      result.ok ? 'text-[#16A34A]' : 'text-[#DC2626]'
                                    }`}
                                    title={result.error || undefined}
                                  >
                                    {result.ok ? 'Posted' : 'Failed'}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {selectedDestinationCount === 0 && (
                    <p className="text-[11px] text-[#D97706]">
                      Select at least one Facebook Page or Instagram handle to enable publishing.
                    </p>
                  )}

                  {igAccounts.length === 0 && (
                    <p className="text-[11px] text-[#64748B] leading-relaxed">
                      No Instagram Professional account is linked to your active Facebook Pages yet. Link it under{' '}
                      <strong className="text-[#0F172A]">Facebook Page Settings → Linked Accounts → Instagram</strong>, then reconnect to enable Instagram posting.
                    </p>
                  )}
                </div>
              );
            })()}

            <div>
              <label className="block font-medium text-[#475569] mb-1">
                Attention Hook (opening line)
              </label>
              <input
                type="text"
                required
                maxLength={200}
                value={postHook}
                onChange={(e) => setPostHook(e.target.value)}
                placeholder="🔥 Back in Stock — Limited Pieces!"
                className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {HOOK_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPostHook(preset)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium text-[#475569] mb-1">SKU</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={postSku}
                  onChange={(e) => setPostSku(e.target.value)}
                  className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Call to Action</label>
                <input
                  type="text"
                  maxLength={140}
                  value={postCta}
                  onChange={(e) => setPostCta(e.target.value)}
                  className="w-full min-h-[42px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#475569] mb-1">
                Short Description
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={postShortDesc}
                onChange={(e) => setPostShortDesc(e.target.value)}
                placeholder="Highlights, material, sizing, or delivery note..."
                className="w-full px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] resize-none"
              />
            </div>

            {/* Product Image Upload or URL */}
            <div className="space-y-2 p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#475569]">Product Photo</span>
                <label className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{uploadingPostImage ? 'Uploading...' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={uploadingPostImage}
                    onChange={(e) => void handleUploadPostImage(e)}
                    className="hidden"
                  />
                </label>
              </div>

              {postImageDataUrl ? (
                <div className="flex items-center gap-3 p-2 rounded bg-white border border-[#E2E8F0]">
                  <img
                    src={postImageDataUrl}
                    alt="Selected upload preview"
                    className="w-14 h-14 rounded object-cover border border-[#E2E8F0] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#0F172A] truncate">
                      {postUploadedFileName || 'Uploaded product photo'}
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {postImageUrl ? 'Saved on server & ready for Meta' : 'Ready to upload to Meta'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPostImageDataUrl('');
                      setPostUploadedFileName('');
                    }}
                    className="p-2 text-[#64748B] hover:text-[#DC2626]"
                    aria-label="Remove uploaded image"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <input
                    type="url"
                    value={postImageUrl}
                    onChange={(e) => setPostImageUrl(e.target.value)}
                    placeholder="Or paste public HTTPS image URL (https://...)"
                    className="w-full min-h-[40px] sm:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                  />
                  {postImageUrl.trim().startsWith('http') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <img
                          src={postImageUrl.trim()}
                          alt="Product URL preview"
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 rounded object-cover border border-[#E2E8F0]"
                        />
                        <span className="text-[10px] text-[#64748B]">Image URL preview</span>
                      </div>
                      {/^https?:\/\/ais-(?:dev|pre)-[a-z0-9-]+\.run\.app\b/i.test(
                        postImageUrl.trim()
                      ) && (
                        <p className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-2.5 py-1.5 leading-relaxed">
                          This link is on a private preview address that Facebook and Instagram cannot read. Click <strong>Upload Image</strong> above to attach the photo directly, or paste a public HTTPS JPG/PNG link.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(postImageDataUrl || postImageUrl.trim().startsWith('http')) && (
                <label className="flex items-center gap-2 text-[11px] text-[#475569] pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveImageToCatalog}
                    onChange={(e) => setSaveImageToCatalog(e.target.checked)}
                    className="rounded border-[#CBD5E1]"
                  />
                  <span>Save Facebook post photo to this product in Catalog</span>
                </label>
              )}

              {validMediaAssets.length > 0 && (
                <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5">
                  <div className="text-[11px] font-medium text-[#64748B]">
                    Pick from Saved Photos ({validMediaAssets.length})
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {validMediaAssets.slice(0, 12).map((asset) => {
                      const selected = !postImageDataUrl && postImageUrl.trim() === asset.url;
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => {
                            setPostImageDataUrl('');
                            setPostUploadedFileName('');
                            setPostImageUrl(asset.url);
                          }}
                          title={asset.label}
                          className={`w-12 h-12 rounded-md overflow-hidden border shrink-0 transition-all ${
                            selected
                              ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                              : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                          }`}
                        >
                          <img
                            src={asset.url}
                            alt={asset.label}
                            referrerPolicy="no-referrer"
                            onError={() => handleMediaAssetError(asset)}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Exact Post Preview */}
            <div className="space-y-1">
              <div className="font-medium text-[#475569]">Post Caption Preview</div>
              <pre className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-sans text-[#0F172A] whitespace-pre-wrap leading-relaxed">
                {composedPostPreview}
              </pre>
            </div>

            {/* Auto-Reply Comment Conversion Triggers */}
            <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] space-y-1">
              <div className="font-semibold text-[#1E3A8A]">
                Auto-Reply Comment Triggers
              </div>
              <p className="text-[11px] text-[#334155] leading-relaxed">
                When buyers comment with{' '}
                <span className="font-mono font-semibold text-[#0F172A]">pp</span>,{' '}
                <span className="font-mono font-semibold text-[#0F172A]">price</span>,{' '}
                <span className="font-mono font-semibold text-[#0F172A]">available</span>,{' '}
                <span className="font-mono font-semibold text-[#0F172A]">order</span>
                {(postSku || publishProduct.sku) ? (
                  <>
                    {' '}or{' '}
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {postSku || publishProduct.sku}
                    </span>
                  </>
                ) : null}
                , SocialDesk automatically links this SKU and replies with price &amp; checkout details.
              </p>
            </div>

            {publishError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#B91C1C] leading-relaxed space-y-2">
                <div>{publishError}</div>
                {onOpenChannelSetup &&
                  (publishError.toLowerCase().includes('reconnect') ||
                    publishError.toLowerCase().includes('token') ||
                    publishError.toLowerCase().includes('store setup')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPublishProduct(null);
                        onOpenChannelSetup();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8]"
                    >
                      Open Store Settings &rarr; Social Channels
                    </button>
                  )}
              </div>
            )}
          </div>
        )}
      </ResponsiveSheet>

      {/* Confirm Product Delete Sheet */}
      <ResponsiveSheet
        open={Boolean(confirmDeleteProduct)}
        onClose={() => setConfirmDeleteProduct(null)}
        title="Delete Product"
        subtitle={
          confirmDeleteProduct
            ? `${confirmDeleteProduct.name} · ${confirmDeleteProduct.sku}`
            : undefined
        }
        maxWidthClass="max-w-sm"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteProduct(null)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!confirmDeleteProduct) return;
                const target = confirmDeleteProduct;
                setConfirmDeleteProduct(null);
                void handleDeleteProduct(target);
              }}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold"
            >
              Delete Product
            </button>
          </div>
        }
      >
        {confirmDeleteProduct && (
          <p className="text-xs text-[#475569] leading-relaxed">
            Are you sure you want to remove <strong className="text-[#0F172A]">{confirmDeleteProduct.name}</strong> from your catalog? Existing checkout links for this SKU will stop working.
          </p>
        )}
      </ResponsiveSheet>
    </div>
  );
};
