export interface IgCommentNode {
  id?: string;
  text?: string;
  message?: string;
  username?: string;
  from?: { id?: string; username?: string };
  timestamp?: string;
  created_time?: string;
  comments?: { data?: IgCommentNode[]; paging?: { next?: string } };
  replies?: { data?: IgCommentNode[]; paging?: { next?: string } };
}

export interface IgMediaNode {
  id?: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  comments_count?: number;
  timestamp?: string;
  comments?: { data?: IgCommentNode[]; paging?: { next?: string } };
}

export interface IgCommentEntry {
  comment: IgCommentNode;
  mediaId: string;
  mediaCaption: string;
}

export function cleanIgUsername(raw?: string | null): string {
  return (raw || '').replace(/^@/, '').trim();
}

export function isSelfInstagramComment(params: {
  fromId?: string;
  username?: string;
  igAccountId?: string;
  igUsername?: string;
}): boolean {
  const fromId = (params.fromId || '').trim();
  const igAccountId = (params.igAccountId || '').trim();
  if (fromId && igAccountId && fromId === igAccountId) {
    return true;
  }
  const uname = cleanIgUsername(params.username).toLowerCase();
  const ownerUname = cleanIgUsername(params.igUsername).toLowerCase();
  if (uname && ownerUname && uname === ownerUname) {
    return true;
  }
  return false;
}

export function buildInstagramCommentIdentity(params: {
  commentId: string;
  fromId?: string;
  username?: string;
}): { senderId: string; senderName: string } {
  const cleanId = params.commentId.trim();
  const cleanFromId = (params.fromId || '').trim();
  const uname = cleanIgUsername(params.username);
  const senderId = cleanFromId || (uname ? `ig_${uname}` : cleanId);
  const senderName = uname
    ? `@${uname.slice(0, 75)}`
    : `Instagram Shopper (${senderId.slice(-4)})`;
  return { senderId, senderName };
}

export function flattenIgMediaComments(mediaItems: IgMediaNode[]): IgCommentEntry[] {
  const seen = new Set<string>();
  const flat: IgCommentEntry[] = [];

  for (const media of mediaItems) {
    const mediaId = (media.id || '').trim();
    const mediaCaption = (media.caption || '').trim().slice(0, 600);
    for (const c of media.comments?.data ?? []) {
      const cId = (c.id || '').trim();
      if (cId && !seen.has(cId)) {
        seen.add(cId);
        flat.push({ comment: c, mediaId, mediaCaption });
      }
      const nested = [...(c.replies?.data ?? []), ...(c.comments?.data ?? [])];
      for (const reply of nested) {
        const rId = (reply.id || '').trim();
        if (rId && !seen.has(rId)) {
          seen.add(rId);
          flat.push({ comment: reply, mediaId, mediaCaption });
        }
      }
    }
  }

  return flat;
}

export function shouldFetchDirectIgComments(
  media: IgMediaNode,
  opts: { strippedFromField?: boolean; strippedRepliesField?: boolean }
): boolean {
  if (!media.id) return false;
  const inlineCount = media.comments?.data?.length ?? 0;
  if (inlineCount === 0) {
    // Only worth querying directly if comments_count isn't explicitly 0
    return media.comments_count === undefined || media.comments_count > 0;
  }
  if (typeof media.comments_count === 'number' && media.comments_count > inlineCount) {
    return true;
  }
  if (opts.strippedRepliesField && inlineCount > 0) {
    return true;
  }
  if (opts.strippedFromField && inlineCount > 0) {
    return true;
  }
  return false;
}

export async function fetchInstagramAccountComments(params: {
  graphBaseUrl: string;
  igAccountId: string;
  pageToken: string;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  error?: string;
  mediaItems: IgMediaNode[];
  flatComments: IgCommentEntry[];
  enrichedRepliesCount: number;
}> {
  const fetchImpl = params.fetchFn ?? fetch;
  const baseUrl = params.graphBaseUrl.replace(/\/+$/, '');

  const fetchMediaAttempt = async (fields: string) => {
    const all: IgMediaNode[] = [];
    let nextUrl: string | null = (() => {
      const u = new URL(`${baseUrl}/${encodeURIComponent(params.igAccountId)}/media`);
      u.searchParams.set('fields', fields);
      u.searchParams.set('limit', '25');
      u.searchParams.set('access_token', params.pageToken);
      return u.toString();
    })();

    let pageCount = 0;
    while (nextUrl && pageCount < 2) {
      pageCount += 1;
      const resp = await fetchImpl(nextUrl);
      const json = (await resp.json()) as {
        data?: IgMediaNode[];
        paging?: { next?: string };
        error?: { code?: number; message?: string };
      };
      if (!resp.ok || json.error) {
        if (all.length > 0) break;
        return { ok: false, data: [] as IgMediaNode[], error: json.error?.message };
      }
      if (Array.isArray(json.data)) {
        all.push(...json.data);
      }
      nextUrl = typeof json.paging?.next === 'string' && json.paging.next ? json.paging.next : null;
    }

    return { ok: true, data: all, error: undefined };
  };

  let strippedFromField = false;
  let strippedRepliesField = false;

  let mediaAttempt = await fetchMediaAttempt(
    'id,caption,media_type,media_product_type,comments_count,timestamp,comments.limit(50){id,text,username,timestamp,from{id,username},replies.limit(20){id,text,username,timestamp,from{id,username}}}'
  );
  if (!mediaAttempt.ok) {
    strippedFromField = true;
    mediaAttempt = await fetchMediaAttempt(
      'id,caption,media_type,comments_count,timestamp,comments.limit(50){id,text,username,timestamp,replies.limit(20){id,text,username,timestamp}}'
    );
  }
  if (!mediaAttempt.ok) {
    strippedRepliesField = true;
    mediaAttempt = await fetchMediaAttempt(
      'id,caption,comments_count,timestamp,comments.limit(50){id,text,username,timestamp}'
    );
  }
  if (!mediaAttempt.ok) {
    mediaAttempt = await fetchMediaAttempt(
      'id,caption,timestamp,comments.limit(30){id,text,username,timestamp}'
    );
  }

  if (!mediaAttempt.ok) {
    return {
      ok: false,
      error:
        mediaAttempt.error ||
        'Could not read Instagram comments (reconnect Meta to grant instagram_manage_comments).',
      mediaItems: [],
      flatComments: [],
      enrichedRepliesCount: 0,
    };
  }

  const mediaItems = mediaAttempt.data;
  const mediaNeedingDirect = mediaItems
    .filter((m) => shouldFetchDirectIgComments(m, { strippedFromField, strippedRepliesField }))
    .slice(0, 15);

  if (mediaNeedingDirect.length > 0) {
    await Promise.all(
      mediaNeedingDirect.map(async (m) => {
        if (!m.id) return;
        const tryDirect = async (fields: string): Promise<IgCommentNode[] | null> => {
          const collected: IgCommentNode[] = [];
          let nextUrl: string | null = (() => {
            const dUrl = new URL(`${baseUrl}/${encodeURIComponent(m.id!)}/comments`);
            dUrl.searchParams.set('fields', fields);
            dUrl.searchParams.set('limit', '50');
            dUrl.searchParams.set('access_token', params.pageToken);
            return dUrl.toString();
          })();

          let pageCount = 0;
          while (nextUrl && pageCount < 2) {
            pageCount += 1;
            const dRes = await fetchImpl(nextUrl);
            const dJson = (await dRes.json()) as {
              data?: IgCommentNode[];
              paging?: { next?: string };
              error?: { message?: string };
            };
            if (!dRes.ok || dJson.error || !Array.isArray(dJson.data)) {
              if (collected.length > 0) return collected;
              return null;
            }
            collected.push(...dJson.data);
            nextUrl =
              typeof dJson.paging?.next === 'string' && dJson.paging.next ? dJson.paging.next : null;
          }
          return collected;
        };

        try {
          const direct =
            (await tryDirect(
              'id,text,username,timestamp,from{id,username},replies.limit(20){id,text,username,timestamp,from{id,username}}'
            )) ??
            (await tryDirect(
              'id,text,username,timestamp,replies.limit(20){id,text,username,timestamp}'
            )) ??
            (await tryDirect('id,text,username,timestamp'));

          if (direct && direct.length > 0) {
            const byId = new Map<string, IgCommentNode>();
            for (const existing of m.comments?.data ?? []) {
              if (existing.id) byId.set(existing.id, existing);
            }
            for (const fresh of direct) {
              if (fresh.id) byId.set(fresh.id, fresh);
            }
            m.comments = { data: Array.from(byId.values()) };
          }
        } catch {
          // ignore individual media direct lookup error
        }
      })
    );
  }

  let enrichedRepliesCount = 0;
  if (strippedRepliesField) {
    const parentsNeedingReplies: IgCommentNode[] = [];
    for (const m of mediaItems) {
      for (const c of m.comments?.data ?? []) {
        if (c.id && !c.replies?.data?.length) {
          parentsNeedingReplies.push(c);
        }
        if (parentsNeedingReplies.length >= 12) break;
      }
      if (parentsNeedingReplies.length >= 12) break;
    }

    if (parentsNeedingReplies.length > 0) {
      await Promise.all(
        parentsNeedingReplies.map(async (c) => {
          if (!c.id) return;
          try {
            const rUrl = new URL(`${baseUrl}/${encodeURIComponent(c.id)}/replies`);
            rUrl.searchParams.set('fields', 'id,text,username,timestamp');
            rUrl.searchParams.set('limit', '20');
            rUrl.searchParams.set('access_token', params.pageToken);
            const rRes = await fetchImpl(rUrl.toString());
            if (!rRes.ok) return;
            const rJson = (await rRes.json()) as { data?: IgCommentNode[]; error?: unknown };
            if (!rJson.error && Array.isArray(rJson.data) && rJson.data.length > 0) {
              c.replies = { data: rJson.data };
              enrichedRepliesCount += rJson.data.length;
            }
          } catch {
            // ignore individual reply lookup error
          }
        })
      );
    }
  }

  return {
    ok: true,
    mediaItems,
    flatComments: flattenIgMediaComments(mediaItems),
    enrichedRepliesCount,
  };
}
