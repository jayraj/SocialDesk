import { cleanIgUsername } from './instagramComments.ts';

export interface MetaConvParticipant {
  id?: string;
  name?: string;
  username?: string;
}

export interface MetaConvMessageNode {
  id?: string;
  message?: string;
  created_time?: string;
  sticker?: string;
  story?: { mention?: { link?: string }; reply_to?: { link?: string } };
  from?: MetaConvParticipant;
  to?: { data?: MetaConvParticipant[] };
  attachments?: {
    data?: Array<{
      mime_type?: string;
      name?: string;
      image_data?: { url?: string };
      video_data?: { url?: string };
      file_url?: string;
    }>;
  };
}

export interface MetaConversationNode {
  id?: string;
  updated_time?: string;
  participants?: { data?: MetaConvParticipant[] };
  messages?: { data?: MetaConvMessageNode[] };
}

export interface SyncedMetaDmItem {
  id: string;
  channel: 'facebook' | 'instagram';
  senderId: string;
  senderName: string;
  text: string;
  receivedAt: string;
  conversationId: string;
}

export function extractMetaDmText(msg: MetaConvMessageNode): string {
  const plain = (msg.message || '').trim();
  if (plain) return plain.slice(0, 1800);
  if (msg.sticker) return '[Sent sticker]';
  const atts = msg.attachments?.data ?? [];
  if (atts.length > 0) {
    const first = atts[0];
    const mime = (first.mime_type || '').toLowerCase();
    if (first.image_data?.url || mime.startsWith('image/')) return '[Sent image attachment]';
    if (first.video_data?.url || mime.startsWith('video/')) return '[Sent video attachment]';
    if (mime.startsWith('audio/')) return '[Sent audio attachment]';
    return first.name ? `[Sent attachment: ${first.name.slice(0, 60)}]` : '[Sent attachment]';
  }
  if (msg.story) return '[Replied to your Instagram story]';
  return '';
}

export function isSelfMetaDmSender(params: {
  senderId?: string;
  senderUsername?: string;
  pageId: string;
  igAccountId?: string;
  igUsername?: string;
}): boolean {
  const sid = (params.senderId || '').trim();
  if (sid) {
    if (params.pageId && sid === params.pageId) return true;
    if (params.igAccountId && sid === params.igAccountId) return true;
  }
  const sUser = cleanIgUsername(params.senderUsername).toLowerCase();
  const ownIg = cleanIgUsername(params.igUsername).toLowerCase();
  if (sUser && ownIg && sUser === ownIg) return true;
  return false;
}

export function extractMetaDmCustomer(params: {
  msg: MetaConvMessageNode;
  participants: MetaConvParticipant[];
  channel: 'facebook' | 'instagram';
  pageId: string;
  igAccountId?: string;
  igUsername?: string;
}): { senderId: string; senderName: string } | null {
  const { msg, participants, channel, pageId, igAccountId, igUsername } = params;

  const fromId = (msg.from?.id || '').trim();
  const fromUsername = cleanIgUsername(msg.from?.username);

  if (
    isSelfMetaDmSender({
      senderId: fromId,
      senderUsername: fromUsername,
      pageId,
      igAccountId,
      igUsername,
    })
  ) {
    return null;
  }

  // Fallback participant lookup when Graph returns partial `from`
  const customerParticipant =
    participants.find(
      (p) =>
        !isSelfMetaDmSender({
          senderId: p.id,
          senderUsername: p.username,
          pageId,
          igAccountId,
          igUsername,
        })
    ) ?? null;

  const senderId = fromId || (customerParticipant?.id || '').trim();
  if (!senderId) {
    return null;
  }

  const rawName = (msg.from?.name || customerParticipant?.name || '').trim();
  const rawUname = fromUsername || cleanIgUsername(customerParticipant?.username);

  const senderName =
    rawName ||
    (rawUname ? `@${rawUname.slice(0, 75)}` : '') ||
    (channel === 'instagram'
      ? `Instagram Shopper (${senderId.slice(-4)})`
      : `Facebook Shopper (${senderId.slice(-4)})`);

  return {
    senderId,
    senderName: senderName.slice(0, 90),
  };
}

export async function fetchMetaConversationsMessages(params: {
  graphBaseUrl: string;
  pageId: string;
  pageToken: string;
  platform: 'messenger' | 'instagram';
  igAccountId?: string;
  igUsername?: string;
  maxAgeDays?: number;
  nowMs?: number;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  error?: string;
  conversationsChecked: number;
  messagesChecked: number;
  items: SyncedMetaDmItem[];
}> {
  const fetchImpl = params.fetchFn ?? fetch;
  const baseUrl = params.graphBaseUrl.replace(/\/+$/, '');
  const channel: 'facebook' | 'instagram' =
    params.platform === 'instagram' ? 'instagram' : 'facebook';
  const maxAgeDays = params.maxAgeDays ?? 30;
  const cutoffMs = (params.nowMs ?? Date.now()) - maxAgeDays * 24 * 60 * 60 * 1000;

  const fieldCandidates =
    params.platform === 'instagram'
      ? [
          'id,updated_time,participants{id,name,username},messages.limit(10){id,message,from{id,name,username},created_time,attachments{mime_type,name},story}',
          'id,updated_time,participants{id,username},messages.limit(10){id,message,from{id,username},created_time}',
          'id,updated_time,messages.limit(10){id,message,from,created_time}',
        ]
      : [
          'id,updated_time,participants{id,name},messages.limit(10){id,message,from{id,name},created_time,attachments{mime_type,name},sticker}',
          'id,updated_time,participants{id,name},messages.limit(10){id,message,from{id,name},created_time}',
          'id,updated_time,participants,messages.limit(10){id,message,from,created_time}',
        ];

  let convList: MetaConversationNode[] = [];
  let succeeded = false;
  let lastError: string | undefined;

  for (const fields of fieldCandidates) {
    try {
      const url = new URL(`${baseUrl}/${encodeURIComponent(params.pageId)}/conversations`);
      url.searchParams.set('platform', params.platform);
      url.searchParams.set('fields', fields);
      url.searchParams.set('limit', '20');
      url.searchParams.set('access_token', params.pageToken);

      const resp = await fetchImpl(url.toString());
      const json = (await resp.json()) as {
        data?: MetaConversationNode[];
        error?: { code?: number; message?: string };
      };
      if (resp.ok && !json.error) {
        convList = Array.isArray(json.data) ? json.data : [];
        succeeded = true;
        break;
      }
      lastError = json.error?.message || `HTTP ${resp.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error reading conversations';
    }
  }

  if (!succeeded) {
    return {
      ok: false,
      error: lastError,
      conversationsChecked: 0,
      messagesChecked: 0,
      items: [],
    };
  }

  const items: SyncedMetaDmItem[] = [];
  const seenIds = new Set<string>();
  let conversationsChecked = 0;
  let messagesChecked = 0;

  for (const conv of convList) {
    if (conv.updated_time) {
      const updatedMs = Date.parse(conv.updated_time);
      if (Number.isFinite(updatedMs) && updatedMs < cutoffMs) {
        continue;
      }
    }
    conversationsChecked += 1;
    const participants = conv.participants?.data ?? [];
    // Graph returns newest message first; reverse so oldest arrives first when ingesting
    const rawMessages = [...(conv.messages?.data ?? [])].reverse();
    for (const msg of rawMessages) {
      const msgId = (msg.id || '').trim();
      if (!msgId || seenIds.has(msgId)) continue;
      seenIds.add(msgId);
      messagesChecked += 1;

      const text = extractMetaDmText(msg);
      if (!text) continue;

      const customer = extractMetaDmCustomer({
        msg,
        participants,
        channel,
        pageId: params.pageId,
        igAccountId: params.igAccountId,
        igUsername: params.igUsername,
      });
      if (!customer) continue;

      items.push({
        id: msgId,
        channel,
        senderId: customer.senderId,
        senderName: customer.senderName,
        text,
        receivedAt: msg.created_time || conv.updated_time || new Date().toISOString(),
        conversationId: (conv.id || '').trim(),
      });
    }
  }

  return {
    ok: true,
    conversationsChecked,
    messagesChecked,
    items,
  };
}
