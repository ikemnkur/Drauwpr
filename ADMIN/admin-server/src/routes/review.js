/**
 * Review pages: verification documents, ads / promos, post moderation (posts, post flags, user flags).
 * Ported from the legacy server-admin.js; business logic of the action endpoints is unchanged.
 */
const fs = require('fs');
const path = require('path');
const {
  ensureVerificationReviewColumns,
  ensurePromoSubmissionsTable,
  ensurePostModerationTables,
} = require('../lib/reviewSchema');

const DEFAULT_MAIN_SERVER_URL = 'http://localhost:4000';
const POST_STATUSES = ['draft', 'pending', 'active', 'dropped', 'expired', 'removed', 'hidden', 'boosted'];
const POST_SORT_COLUMNS = ['created_at', 'updated_at', 'title', 'views', 'status'];

/** Base URL of the main server, used by the portal to resolve relative upload paths such as /uploads/... */
function getAssetBase() {
  const raw = String(process.env.MAIN_SERVER_URL || '').trim() || DEFAULT_MAIN_SERVER_URL;
  return raw.replace(/\/+$/, '');
}

function getUploadsDir() {
  return process.env.MAIN_SERVER_UPLOADS_DIR || path.resolve(__dirname, '../../../server/uploads');
}

/**
 * Stored verification paths win; otherwise look for facePic_* / idPhoto_* files the main server saved
 * under uploads/verification/<username>/ (same fallback as the legacy page).
 */
function getVerificationAssets(row = {}) {
  const username = String(row.username || '').trim();
  const assets = {
    facePath: row.verificationFacePath ? String(row.verificationFacePath) : '',
    idPath: row.verificationIdPath ? String(row.verificationIdPath) : '',
  };

  if ((!assets.facePath || !assets.idPath) && username) {
    try {
      const root = path.resolve(getUploadsDir(), 'verification');
      const dir = path.resolve(root, username);
      // usernames come from user input: never read outside uploads/verification
      if (path.dirname(dir) === root) {
        const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
        for (const fileName of files) {
          const publicUrl = `/uploads/verification/${encodeURIComponent(username)}/${encodeURIComponent(fileName)}`;
          if (!assets.facePath && /^facePic_/i.test(fileName)) assets.facePath = publicUrl;
          if (!assets.idPath && /^idPhoto_/i.test(fileName)) assets.idPath = publicUrl;
        }
      }
    } catch {
      // ignore missing directories
    }
  }

  return assets;
}

function normalizeTagsValue(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return JSON.stringify(parsed.map((x) => String(x || '').trim()).filter(Boolean));
      }
    } catch {
      return raw;
    }
  }
  const tags = raw.split(',').map((part) => String(part || '').trim()).filter(Boolean);
  return JSON.stringify(tags);
}

async function countByStatus(query) {
  const rows = await query.select('status').count('* as n').groupBy('status');
  return rows.map((r) => ({ status: String(r.status || ''), n: Number(r.n || 0) }));
}

module.exports = function register(router, ctx) {
  const { knex } = ctx;

  const fail = (res, err, fallback) => res.status(500).json({ ok: false, error: err.message || fallback });

  // ── Verification documents ──────────────────────────────

  router.get('/review/verifications', async (req, res) => {
    try {
      await ensureVerificationReviewColumns(knex);
      const statusFilter = String(req.query.status || 'pending');

      const rows = await knex('userData')
        .select(
          'id',
          'username',
          'email',
          'firstName',
          'lastName',
          'phoneNumber',
          'birthDate',
          'credits',
          'accountPlan',
          'createdAt',
          'updatedAt',
          'verification',
          'verificationFacePath',
          'verificationIdPath',
          'verificationDocsStatus',
          'verificationDocsNotes',
          'verificationDocsReviewedAt',
          'verificationDocsReviewedBy'
        )
        .where((builder) => {
          builder
            .whereNotNull('verificationFacePath')
            .orWhereNotNull('verificationIdPath')
            .orWhere('verification', 'pending')
            .orWhereNotNull('verificationDocsStatus');
        })
        .orderBy('updatedAt', 'desc')
        .orderBy('createdAt', 'desc');

      const submissions = rows
        .map((row) => ({
          ...row,
          verificationDocsStatus: row.verificationDocsStatus || (row.verification === 'pending' ? 'pending' : 'submitted'),
        }))
        .filter((row) => (statusFilter === 'all' ? true : row.verificationDocsStatus === statusFilter))
        .map((row) => ({ ...row, assets: getVerificationAssets(row) }));

      res.json({ status: statusFilter, assetBase: getAssetBase(), submissions });
    } catch (err) {
      fail(res, err, 'Failed to load verification submissions');
    }
  });

  router.post('/review/verification/:userId/:action', async (req, res) => {
    try {
      await ensureVerificationReviewColumns(knex);
      const { userId, action } = req.params;
      const notes = String(req.body?.notes || '').trim() || null;

      if (!['approve', 'reject', 'resubmit'].includes(action)) {
        return res.status(400).json({ ok: false, error: 'Invalid action' });
      }

      const user = await knex('userData').where('id', userId).first();
      if (!user) {
        return res.status(404).json({ ok: false, error: 'User not found' });
      }

      const updates = {
        verificationDocsNotes: notes,
        verificationDocsReviewedAt: knex.fn.now(),
        verificationDocsReviewedBy: 'admin',
      };

      if (action === 'approve') {
        updates.verificationDocsStatus = 'approved';
        updates.verification = user.verification === 'true' ? 'true' : 'pending';
      } else if (action === 'reject') {
        updates.verificationDocsStatus = 'rejected';
        updates.verification = 'docs';
      } else {
        updates.verificationDocsStatus = 'resubmission_requested';
        updates.verification = 'docs';
      }

      await knex('userData').where('id', userId).update(updates);

      return res.json({
        ok: true,
        status: updates.verificationDocsStatus,
        message: action === 'approve'
          ? 'Documents approved.'
          : action === 'reject'
            ? 'Submission rejected.'
            : 'Resubmission requested.',
      });
    } catch (err) {
      return fail(res, err, 'Failed to update submission');
    }
  });

  // ── Ads / promos ────────────────────────────────────────

  router.get('/review/promos', async (req, res) => {
    try {
      await ensurePromoSubmissionsTable(knex);
      const status = String(req.query.status || 'pending');
      let q = knex('promoSubmissions').select('*');
      if (status !== 'all') q = q.where('status', status);
      const rows = await q.orderBy('created_at', 'desc').limit(100);
      const grouped = await countByStatus(knex('promoSubmissions'));
      const sum = (name) => grouped.filter((g) => g.status === name).reduce((acc, g) => acc + g.n, 0);

      res.json({
        status,
        assetBase: getAssetBase(),
        counts: {
          total: grouped.reduce((acc, g) => acc + g.n, 0),
          pending: sum('pending'),
          approved: sum('approved'),
          rejected: sum('rejected'),
          hold: sum('hold'),
        },
        rows,
      });
    } catch (err) {
      fail(res, err, 'Failed to load promo submissions');
    }
  });

  router.post('/review/promos/:id/:action', async (req, res) => {
    try {
      await ensurePromoSubmissionsTable(knex);
      const { id, action } = req.params;
      const statusMap = { approve: 'approved', hold: 'hold', reject: 'rejected' };
      const nextStatus = Object.hasOwn(statusMap, action) ? statusMap[action] : undefined;
      if (!nextStatus) return res.status(400).json({ ok: false, error: 'Invalid action' });

      const updated = await knex('promoSubmissions')
        .where('id', id)
        .update({
          status: nextStatus,
          adminNotes: String(req.body?.adminNotes || '').trim() || null,
          updated_at: knex.fn.now(),
        });

      if (!updated) return res.status(404).json({ ok: false, error: 'Submission not found' });
      return res.json({ ok: true, status: nextStatus });
    } catch (err) {
      return fail(res, err, 'Failed to update promo submission');
    }
  });

  // ── Post moderation: listing + flag queues ──────────────

  router.get('/review/posts', async (req, res) => {
    try {
      await ensurePostModerationTables(knex);

      const statusFilter = String(req.query.status || '').trim();
      const typeFilter = String(req.query.type || '').trim();
      const search = String(req.query.search || '').trim();
      const sortBy = POST_SORT_COLUMNS.includes(String(req.query.sort || '')) ? String(req.query.sort) : 'created_at';
      const sortDir = String(req.query.dir || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '25'), 10) || 25, 5), 100);
      const page = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1);

      const buildBase = () => knex('posts')
        .leftJoin('userData', 'posts.creatorId', 'userData.id')
        .modify((q) => {
          if (statusFilter) q.where('posts.status', statusFilter);
          if (typeFilter) q.where('posts.fileType', typeFilter);
          if (search) {
            q.where((sq) => {
              sq.where('posts.id', 'like', `%${search}%`)
                .orWhere('posts.title', 'like', `%${search}%`)
                .orWhere('userData.username', 'like', `%${search}%`);
            });
          }
        });

      const [{ total }] = await buildBase().count('posts.id as total');
      const totalRows = Number(total || 0);
      const totalPages = Math.max(Math.ceil(totalRows / limit), 1);
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      const posts = await buildBase()
        .select(
          'posts.id',
          'posts.title',
          'posts.status',
          'posts.fileType',
          'posts.created_at',
          'posts.updated_at',
          'posts.isPublic',
          'posts.views',
          'posts.creatorId',
          'userData.username as creatorName',
          'userData.isBanned as creatorBanned',
          knex.raw('(SELECT COUNT(*) FROM postFlags pf WHERE pf.postId = posts.id) as postFlagCount'),
          knex.raw("(SELECT COUNT(*) FROM userFlags uf WHERE uf.userId = posts.creatorId AND uf.status IN ('open','reviewed')) as creatorOpenFlagCount")
        )
        .orderBy(`posts.${sortBy}`, sortDir)
        .limit(limit)
        .offset(offset);

      const statuses = await countByStatus(knex('posts'));
      const postFlags = await knex('postFlags as pf')
        .leftJoin('posts as p', 'pf.postId', 'p.id')
        .leftJoin('userData as u', 'p.creatorId', 'u.id')
        .leftJoin('userData as f', 'pf.userId', 'f.id')
        .select(
          'pf.id',
          'pf.postId',
          'pf.userId',
          'pf.reason',
          'pf.description',
          'pf.created_at',
          'p.title as postTitle',
          'u.id as creatorId',
          'u.username as creatorName',
          'f.username as flaggedByName'
        )
        .orderBy('pf.created_at', 'desc')
        .limit(100);

      const userFlags = await knex('userFlags as uf')
        .leftJoin('userData as u', 'uf.userId', 'u.id')
        .leftJoin('userData as fb', 'uf.flaggedBy', 'fb.id')
        .select(
          'uf.id',
          'uf.userId',
          'uf.flaggedBy',
          'uf.reason',
          'uf.description',
          'uf.status',
          'uf.moderatorNote',
          'uf.created_at',
          'u.username as targetUsername',
          'u.isBanned as targetBanned',
          'fb.username as flaggedByName'
        )
        .orderByRaw("FIELD(uf.status, 'open', 'reviewed', 'actioned', 'dismissed')")
        .orderBy('uf.created_at', 'desc')
        .limit(100);

      const statusTotal = (names) => statuses.filter((s) => names.includes(s.status)).reduce((acc, s) => acc + s.n, 0);

      res.json({
        posts,
        total: totalRows,
        page: safePage,
        limit,
        totalPages,
        filters: { status: statusFilter, type: typeFilter, search, sort: sortBy, dir: sortDir },
        counts: {
          totalPosts: statuses.reduce((acc, s) => acc + s.n, 0),
          pendingPosts: statusTotal(['pending']),
          hiddenOrRemoved: statusTotal(['hidden', 'removed']),
          postFlags: postFlags.length,
          openUserFlags: userFlags.filter((f) => ['open', 'reviewed'].includes(String(f.status || ''))).length,
        },
        postFlags,
        userFlags,
      });
    } catch (err) {
      fail(res, err, 'Failed to load moderation queue');
    }
  });

  // Legacy page path was /review/post/:id; the portal route (and so this endpoint) is /review/posts/:id.
  router.get('/review/posts/:id', async (req, res) => {
    try {
      await ensurePostModerationTables(knex);

      const post = await knex('posts as p')
        .leftJoin('userData as u', 'p.creatorId', 'u.id')
        .select('p.*', 'u.username as creatorName', 'u.email as creatorEmail', 'u.isBanned as creatorBanned')
        .where('p.id', req.params.id)
        .first();

      if (!post) return res.status(404).json({ error: 'Post not found', message: `No post with ID ${req.params.id}` });

      const postFlags = await knex('postFlags as pf')
        .leftJoin('userData as u', 'pf.userId', 'u.id')
        .select('pf.*', 'u.username as flaggedByName')
        .where('pf.postId', post.id)
        .orderBy('pf.created_at', 'desc');

      const creatorFlags = await knex('userFlags as uf')
        .leftJoin('userData as fb', 'uf.flaggedBy', 'fb.id')
        .select('uf.*', 'fb.username as flaggedByName')
        .where('uf.userId', post.creatorId)
        .orderByRaw("FIELD(uf.status, 'open', 'reviewed', 'actioned', 'dismissed')")
        .orderBy('uf.created_at', 'desc')
        .limit(100);

      res.json({ post, postFlags, creatorFlags, assetBase: getAssetBase() });
    } catch (err) {
      fail(res, err, 'Failed to load post moderation detail');
    }
  });

  // ── Post moderation actions ─────────────────────────────

  router.post('/review/post/:id/update', async (req, res) => {
    try {
      const postId = String(req.params.id || '').trim();
      if (!postId) return res.status(400).json({ ok: false, error: 'Invalid post id' });

      const payload = {
        title: String(req.body?.title || '').trim() || null,
        description: String(req.body?.description || '').trim() || null,
        tags: normalizeTagsValue(req.body?.tags),
        status: String(req.body?.status || '').trim(),
        isPublic: Number(req.body?.isPublic) ? 1 : 0,
        mature: Number(req.body?.mature) ? 1 : 0,
        mediaDuration: String(req.body?.mediaDuration || '').trim() || null,
        link: String(req.body?.link || '').trim() || null,
        thumbnailUrl: String(req.body?.thumbnailUrl || '').trim() || null,
        trailerUrl: String(req.body?.trailerUrl || '').trim() || null,
      };

      if (!POST_STATUSES.includes(payload.status)) {
        return res.status(400).json({ ok: false, error: 'Invalid post status' });
      }

      const updated = await knex('posts')
        .where('id', postId)
        .update({
          title: payload.title,
          description: payload.description,
          tags: payload.tags,
          status: payload.status,
          isPublic: payload.isPublic,
          mature: payload.mature,
          // some databases have no posts.mediaDuration column: the portal omits the key there
          ...(req.body?.mediaDuration !== undefined ? { mediaDuration: payload.mediaDuration } : {}),
          link: payload.link,
          thumbnailUrl: payload.thumbnailUrl,
          trailerUrl: payload.trailerUrl,
          updated_at: knex.fn.now(),
        });

      if (!updated) return res.status(404).json({ ok: false, error: 'Post not found' });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to update post attributes');
    }
  });

  router.post('/review/post/:id/approve', async (req, res) => {
    try {
      const updated = await knex('posts')
        .where('id', req.params.id)
        .whereIn('status', ['pending', 'draft', 'hidden'])
        .update({ status: 'active', updated_at: knex.fn.now() });
      if (!updated) return res.status(404).json({ ok: false, error: 'Post not found or cannot be approved' });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to approve post');
    }
  });

  router.post('/review/post/:id/reject', async (req, res) => {
    try {
      const updated = await knex('posts')
        .where('id', req.params.id)
        .whereIn('status', ['pending', 'active', 'boosted'])
        .update({ status: 'hidden', updated_at: knex.fn.now() });
      if (!updated) return res.status(404).json({ ok: false, error: 'Post not found or cannot be rejected' });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to reject post');
    }
  });

  router.post('/review/post/:id/remove', async (req, res) => {
    try {
      const updated = await knex('posts')
        .where('id', req.params.id)
        .whereNot('status', 'removed')
        .update({ status: 'removed', isPublic: 0, updated_at: knex.fn.now() });
      if (!updated) return res.status(404).json({ ok: false, error: 'Post not found or already removed' });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to remove post');
    }
  });

  router.post('/review/post-flag/:id/:action', async (req, res) => {
    try {
      await ensurePostModerationTables(knex);

      const flagId = String(req.params.id || '').trim();
      const action = String(req.params.action || '').trim().toLowerCase();
      if (!flagId) return res.status(400).json({ ok: false, error: 'Invalid flag id' });
      if (!['dismiss', 'remove_post'].includes(action)) {
        return res.status(400).json({ ok: false, error: 'Invalid post flag action' });
      }

      const flag = await knex('postFlags').where('id', flagId).first();
      if (!flag) return res.status(404).json({ ok: false, error: 'Post flag not found' });

      if (action === 'remove_post') {
        await knex('posts').where('id', flag.postId).update({ status: 'removed', isPublic: 0, updated_at: knex.fn.now() });
      }

      await knex('postFlags').where('id', flagId).del();
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to process post flag action');
    }
  });

  router.post('/review/user-flag/:id/:status', async (req, res) => {
    try {
      await ensurePostModerationTables(knex);

      const flagId = String(req.params.id || '').trim();
      const status = String(req.params.status || '').trim().toLowerCase();
      const moderatorNote = String(req.body?.moderatorNote || '').trim() || null;
      if (!flagId) return res.status(400).json({ ok: false, error: 'Invalid flag id' });
      if (!['open', 'reviewed', 'actioned', 'dismissed'].includes(status)) {
        return res.status(400).json({ ok: false, error: 'Invalid user flag status' });
      }

      const updated = await knex('userFlags')
        .where('id', flagId)
        .update({
          status,
          moderatorNote,
          updated_at: knex.fn.now(),
        });

      if (!updated) return res.status(404).json({ ok: false, error: 'User flag not found' });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err, 'Failed to update user flag');
    }
  });
};
