import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  ActivateVendorSubscriptionInput,
  CreateVendorComplaintInput,
  CreateVendorReviewInput,
  UpdateVendorEnquiryInput,
  VendorSortOption,
  VendorTier,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { membersWithPermission, type Recipient, userById } from '../notifications/recipients.js';
import { syncInventoryItemToVendor } from './vendor-inventory-sync.js';
import {
  calculateVendorSubscriptionPrice,
  computeEarnedBadges,
  computeReviewAverage,
  DEFAULT_VENDOR_RANKING_WEIGHTS,
  scoreVendorForRanking,
  type VendorRankingWeights,
} from './vendor-logic.js';

export interface VendorProfileRow {
  id: string;
  tenant_id: string;
  vendor_code: string;
  trading_name: string;
  business_type: string;
  category: string;
  description: string | null;
  contact_phone: string | null;
  whatsapp_phone: string | null;
  contact_email: string | null;
  website: string | null;
  state: string | null;
  lga: string | null;
  address: string | null;
  delivery_policy: string | null;
  return_policy: string | null;
  stock_source: string;
  tier: VendorTier;
  subscription_status: string;
  subscription_ends_at: string | null;
  grace_ends_at: string | null;
  erp_discount_applied: boolean;
  verification_status: string;
  compliance_restricted: boolean;
  restriction_reason: string | null;
  published: boolean;
  featured: boolean;
  badges: string[];
  vendor_only: boolean;
  rating_avg: string;
  review_count: number;
  profile_views: number;
}

export interface VendorProductRow {
  id: string;
  vendor_id: string;
  inventory_item_id: string | null;
  sku: string;
  name: string;
  category: string;
  description: string | null;
  pricing_mode: string;
  unit_price: string | null;
  min_order_qty: number;
  unit_label: string;
  available_qty: number;
  is_service: boolean;
  sync_from_inventory: boolean;
  status: string;
  stock_updated_at: string;
}

@Injectable()
export class VendorService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /**
   * Tells people in one business about a quotation. Runs as that business, after the change that
   * caused it has been saved, and never fails the request: a lost notification is not worth undoing
   * a quotation over.
   */
  private async notifyQuotation(
    tenantId: string,
    pick: (tx: Tx) => Promise<Recipient[]>,
    n: { title: string; body: string; link: string; enquiryId: string },
  ) {
    await this.db
      .forTenant(tenantId, async (tx) => {
        for (const to of await pick(tx)) {
          await this.notifications.create(tx, tenantId, {
            userId: to.userId,
            email: to.email,
            category: 'invoices',
            title: n.title,
            body: n.body,
            link: n.link,
            data: { enquiryId: n.enquiryId },
          });
        }
      })
      .catch(() => undefined);
  }

  /** The vendor's team: everyone who can open the vendor workspace and its enquiries. */
  private sellerTeam = (tx: Tx) => membersWithPermission(tx, 'dashboard:overview:read');

  /** The person who asked for the quote, or, if they have left, the buyer's purchasing team. */
  private buyerContact = (userId: string | null) => async (tx: Tx) => {
    const who = userId ? await userById(tx, userId) : undefined;
    return who ? [who] : membersWithPermission(tx, 'accounting:contact:create');
  };

  async getMyVendor(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: profiles } = await tx.query<VendorProfileRow>(
        `SELECT * FROM vendor_profiles WHERE tenant_id = $1`,
        [tenantId],
      );
      const profile = profiles[0] ?? null;
      if (!profile) {
        const { rows: orgs } = await tx.query<{
          name: string;
          email: string | null;
          phone: string | null;
          address: string | null;
        }>(`SELECT name, email, phone, address FROM tenants WHERE id = $1`, [tenantId]);
        return { enrolled: false as const, org: orgs[0] ?? null };
      }

      const { rows: products } = await tx.query<VendorProductRow>(
        `SELECT * FROM vendor_products WHERE vendor_id = $1 ORDER BY updated_at DESC`,
        [profile.id],
      );
      const { rows: enquiries } = await tx.query<{
        id: string;
        buyer_name: string;
        buyer_contact: string | null;
        quantity: number;
        delivery_location: string | null;
        message: string;
        quoted_amount: string | null;
        vendor_reply: string | null;
        status: string;
        created_at: string;
      }>(
        `SELECT id, buyer_name, buyer_contact, quantity, delivery_location, message,
                quoted_amount::text, vendor_reply, status, created_at::text
           FROM vendor_enquiries
          WHERE vendor_tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 50`,
        [tenantId],
      );

      // Expose only public ERP fields (never cost_price / avg_cost) for sync toggles
      const { rows: erpItems } = await tx.query<{
        id: string;
        name: string;
        sku: string | null;
        unit_price: string;
        item_type: string;
        publish_to_vendor_network: boolean;
        stock_qty: number;
      }>(
        `SELECT i.id, i.name, i.sku, i.unit_price::text, i.item_type, i.publish_to_vendor_network,
                COALESCE((SELECT FLOOR(SUM(sb.quantity_milli) / 1000)::int FROM stock_balances sb WHERE sb.item_id = i.id), 0) AS stock_qty
           FROM items i
          WHERE i.is_active = true
          ORDER BY i.name ASC
          LIMIT 100`,
      );

      const totalProducts = products.length;
      const availableProducts = products.filter(
        (p) => p.status === 'published' && (p.is_service || p.available_qty > 0),
      ).length;
      const lowStockProducts = products.filter(
        (p) => !p.is_service && p.available_qty > 0 && p.available_qty <= 10,
      ).length;

      return {
        enrolled: true as const,
        profile,
        kpis: {
          totalProducts,
          availableProducts,
          lowStockProducts,
          profileViews: profile.profile_views,
          enquiriesCount: enquiries.length,
          ratingAvg: Number(profile.rating_avg),
          reviewCount: profile.review_count,
        },
        products,
        enquiries,
        erpItems,
      };
    });
  }

  async onboard(
    tenantId: string,
    userId: string,
    input: {
      tradingName: string;
      businessType: string;
      category: string;
      description?: string;
      contactPhone?: string;
      whatsappPhone?: string;
      contactEmail?: string;
      state?: string;
      address?: string;
      tier: VendorTier;
      vendorOnly?: boolean;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const kycQ = await tx.query<{ approved_cnt: number }>(
        `SELECT COUNT(*)::int AS approved_cnt FROM kyc_verifications WHERE status = 'approved'`,
      );
      const verificationStatus = (kycQ.rows[0]?.approved_cnt ?? 0) >= 6 ? 'approved' : 'pending';
      const code = `VND-${Math.floor(100000 + Math.random() * 900000)}`;
      const badges = verificationStatus === 'approved' ? ['verified_kyc'] : [];

      const { rows } = await tx.query<VendorProfileRow>(
        `INSERT INTO vendor_profiles (
           tenant_id, vendor_code, trading_name, business_type, category, description,
           contact_phone, whatsapp_phone, contact_email, state, address,
           tier, subscription_status, verification_status, published, badges, vendor_only, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, true, $14::text[], $15, $16)
         ON CONFLICT (tenant_id) DO UPDATE SET
           trading_name = EXCLUDED.trading_name,
           business_type = EXCLUDED.business_type,
           category = EXCLUDED.category,
           description = EXCLUDED.description,
           contact_phone = EXCLUDED.contact_phone,
           whatsapp_phone = EXCLUDED.whatsapp_phone,
           contact_email = EXCLUDED.contact_email,
           state = EXCLUDED.state,
           address = EXCLUDED.address,
           tier = EXCLUDED.tier,
           updated_at = now()
         RETURNING *`,
        [
          tenantId,
          code,
          input.tradingName.trim(),
          input.businessType,
          input.category.trim(),
          input.description?.trim() ?? null,
          input.contactPhone?.trim() ?? null,
          input.whatsappPhone?.trim() ?? null,
          input.contactEmail?.trim() ?? null,
          input.state?.trim() ?? null,
          input.address?.trim() ?? null,
          input.tier,
          verificationStatus,
          badges,
          Boolean(input.vendorOnly),
          userId,
        ],
      );

      // Initialize independent vendor subscription record
      const hasErp = await this.hasActiveErpSubscription(tx);
      const planQ = await tx.query<{
        monthly_price_kobo: string;
        erp_discount_bps: number;
        grace_period_days: number;
      }>(
        `SELECT monthly_price_kobo::text, erp_discount_bps, grace_period_days
           FROM vendor_subscription_plans WHERE tier = $1`,
        [input.tier],
      );
      const plan = planQ.rows[0];
      if (plan) {
        const pricing = calculateVendorSubscriptionPrice({
          basePriceKobo: BigInt(plan.monthly_price_kobo),
          hasActiveErpSubscription: hasErp,
          erpDiscountBps: plan.erp_discount_bps,
        });
        await tx.query(
          `INSERT INTO vendor_subscriptions (
             tenant_id, tier, status, base_price_kobo, discount_bps, net_price_kobo,
             current_period_start, current_period_end, grace_ends_at
           ) VALUES (
             $1, $2, 'active', $3::bigint, $4, $5::bigint,
             now(), now() + INTERVAL '30 days', now() + make_interval(days => 30 + $6)
           )
           ON CONFLICT (tenant_id) DO NOTHING`,
          [
            tenantId,
            input.tier,
            pricing.basePriceKobo.toString(),
            pricing.discountBps,
            pricing.netPriceKobo.toString(),
            plan.grace_period_days,
          ],
        );
      }

      await this.audit.record(tx, {
        module: 'org',
        action: 'vendor.onboarded',
        category: 'data',
        entityType: 'vendor_profile',
        entityId: rows[0]!.id,
        changes: { tier: { to: input.tier }, verificationStatus: { to: verificationStatus } },
      });
      return rows[0]!;
    });
  }

  async getSubscription(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const hasErp = await this.hasActiveErpSubscription(tx);
      const plansQ = await tx.query<{
        tier: VendorTier;
        name: string;
        monthly_price_kobo: string;
        max_products: number;
        erp_discount_bps: number;
        grace_period_days: number;
        features: Record<string, unknown>;
      }>(`SELECT * FROM vendor_subscription_plans ORDER BY monthly_price_kobo ASC`);

      const subQ = await tx.query<{
        id: string;
        tier: VendorTier;
        status: string;
        base_price_kobo: string;
        discount_bps: number;
        net_price_kobo: string;
        current_period_start: string;
        current_period_end: string;
        grace_ends_at: string | null;
        auto_renew: boolean;
        last_payment_ref: string | null;
      }>(
        `SELECT id, tier, status, base_price_kobo::text, discount_bps, net_price_kobo::text,
                current_period_start::text, current_period_end::text, grace_ends_at::text,
                auto_renew, last_payment_ref
           FROM vendor_subscriptions
          WHERE tenant_id = $1`,
        [tenantId],
      );

      return {
        hasActiveErpSubscription: hasErp,
        subscription: subQ.rows[0] ?? null,
        plans: plansQ.rows.map((p) => {
          const pricing = calculateVendorSubscriptionPrice({
            basePriceKobo: BigInt(p.monthly_price_kobo),
            hasActiveErpSubscription: hasErp,
            erpDiscountBps: p.erp_discount_bps,
          });
          return {
            tier: p.tier,
            name: p.name,
            maxProducts: p.max_products,
            gracePeriodDays: p.grace_period_days,
            features: p.features,
            basePriceKobo: pricing.basePriceKobo.toString(),
            discountBps: pricing.discountBps,
            netPriceKobo: pricing.netPriceKobo.toString(),
            erpDiscountApplied: pricing.erpDiscountApplied,
          };
        }),
      };
    });
  }

  async activateSubscription(tenantId: string, input: ActivateVendorSubscriptionInput) {
    return this.db.forTenant(tenantId, async (tx) => {
      const vp = await tx.query<{ id: string }>(
        `SELECT id FROM vendor_profiles WHERE tenant_id = $1`,
        [tenantId],
      );
      if (!vp.rows[0]) {
        throw new DomainError('NOT_FOUND', 404, 'Activate your Vendor profile first.');
      }

      const planQ = await tx.query<{
        monthly_price_kobo: string;
        erp_discount_bps: number;
        grace_period_days: number;
      }>(
        `SELECT monthly_price_kobo::text, erp_discount_bps, grace_period_days
           FROM vendor_subscription_plans WHERE tier = $1`,
        [input.tier],
      );
      const plan = planQ.rows[0];
      if (!plan) throw new DomainError('NOT_FOUND', 404, 'Vendor plan not found.');

      const hasErp = await this.hasActiveErpSubscription(tx);
      const pricing = calculateVendorSubscriptionPrice({
        basePriceKobo: BigInt(plan.monthly_price_kobo),
        hasActiveErpSubscription: hasErp,
        erpDiscountBps: plan.erp_discount_bps,
      });

      const subRes = await tx.query<{
        id: string;
        tier: VendorTier;
        status: string;
        net_price_kobo: string;
        discount_bps: number;
        current_period_end: string;
        grace_ends_at: string;
      }>(
        `INSERT INTO vendor_subscriptions (
           tenant_id, tier, status, base_price_kobo, discount_bps, net_price_kobo,
           current_period_start, current_period_end, grace_ends_at, auto_renew, last_payment_ref
         ) VALUES (
           $1, $2, 'active', $3::bigint, $4, $5::bigint,
           now(), now() + INTERVAL '30 days', now() + make_interval(days => 30 + $6), $7, $8
         )
         ON CONFLICT (tenant_id) DO UPDATE SET
           tier = EXCLUDED.tier,
           status = 'active',
           base_price_kobo = EXCLUDED.base_price_kobo,
           discount_bps = EXCLUDED.discount_bps,
           net_price_kobo = EXCLUDED.net_price_kobo,
           current_period_start = now(),
           current_period_end = now() + INTERVAL '30 days',
           grace_ends_at = now() + make_interval(days => 30 + $6),
           auto_renew = EXCLUDED.auto_renew,
           last_payment_ref = COALESCE(EXCLUDED.last_payment_ref, vendor_subscriptions.last_payment_ref),
           updated_at = now()
         RETURNING id, tier, status, net_price_kobo::text, discount_bps, current_period_end::text, grace_ends_at::text`,
        [
          tenantId,
          input.tier,
          pricing.basePriceKobo.toString(),
          pricing.discountBps,
          pricing.netPriceKobo.toString(),
          plan.grace_period_days,
          input.autoRenew,
          input.paymentRef ?? `VND-SUB-${Date.now()}`,
        ],
      );

      await tx.query(
        `UPDATE vendor_profiles
            SET tier = $2,
                subscription_status = 'active',
                subscription_ends_at = now() + INTERVAL '30 days',
                grace_ends_at = now() + make_interval(days => 30 + $3),
                erp_discount_applied = $4,
                updated_at = now()
          WHERE tenant_id = $1`,
        [tenantId, input.tier, plan.grace_period_days, pricing.erpDiscountApplied],
      );

      await this.audit.record(tx, {
        module: 'billing',
        action: 'vendor.subscription_activated',
        category: 'financial',
        entityType: 'vendor_subscription',
        entityId: subRes.rows[0]!.id,
        changes: {
          tier: { to: input.tier },
          netPriceKobo: { to: pricing.netPriceKobo.toString() },
          discountBps: { to: pricing.discountBps },
        },
      });

      return subRes.rows[0]!;
    });
  }

  async toggleInventorySync(tenantId: string, itemId: string, publishToVendorNetwork: boolean) {
    return this.db.forTenant(tenantId, async (tx) => {
      const updated = await tx.query<{ id: string }>(
        `UPDATE items
            SET publish_to_vendor_network = $2, updated_at = now()
          WHERE id = $1 AND tenant_id = $3
          RETURNING id`,
        [itemId, publishToVendorNetwork, tenantId],
      );
      if (updated.rowCount === 0) {
        throw new DomainError('NOT_FOUND', 404, 'Inventory item not found.');
      }
      const sync = await syncInventoryItemToVendor(tx, tenantId, itemId);
      await this.refreshVendorBadges(tx, tenantId);
      return sync;
    });
  }

  async upsertProduct(
    tenantId: string,
    input: {
      id?: string;
      sku: string;
      name: string;
      category: string;
      description?: string;
      pricingMode: 'fixed' | 'range' | 'quote';
      unitPrice?: number | null;
      minOrderQty?: number;
      unitLabel?: string;
      availableQty: number;
      isService?: boolean;
      syncFromInventory?: boolean;
      status?: 'draft' | 'published' | 'hidden' | 'archived';
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: profiles } = await tx.query<{ id: string }>(
        `SELECT id FROM vendor_profiles WHERE tenant_id = $1`,
        [tenantId],
      );
      const vendor = profiles[0];
      if (!vendor) {
        throw new DomainError(
          'NOT_FOUND',
          404,
          'Activate your Vendor profile before adding products.',
        );
      }

      const isService = Boolean(input.isService);
      const qty = Math.max(0, Math.floor(input.availableQty));
      const desiredStatus = input.status ?? 'published';
      const effectiveStatus =
        !isService && qty === 0 && desiredStatus === 'published' ? 'hidden' : desiredStatus;

      if (input.id) {
        const { rows } = await tx.query<VendorProductRow>(
          `UPDATE vendor_products
              SET sku = $2, name = $3, category = $4, description = $5,
                  pricing_mode = $6, unit_price = $7, min_order_qty = $8, unit_label = $9,
                  available_qty = $10, is_service = $11, sync_from_inventory = $12,
                  status = $13, stock_updated_at = now(), updated_at = now()
            WHERE id = $1 AND tenant_id = $14
            RETURNING *`,
          [
            input.id,
            input.sku.trim(),
            input.name.trim(),
            input.category.trim(),
            input.description?.trim() ?? null,
            input.pricingMode,
            input.unitPrice ?? null,
            input.minOrderQty ?? 1,
            input.unitLabel?.trim() || 'unit',
            qty,
            isService,
            Boolean(input.syncFromInventory),
            effectiveStatus,
            tenantId,
          ],
        );
        if (!rows[0]) throw new DomainError('NOT_FOUND', 404, 'Product not found.');
        await this.refreshVendorBadges(tx, tenantId);
        return rows[0];
      }

      const { rows } = await tx.query<VendorProductRow>(
        `INSERT INTO vendor_products (
           tenant_id, vendor_id, sku, name, category, description,
           pricing_mode, unit_price, min_order_qty, unit_label,
           available_qty, is_service, sync_from_inventory, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [
          tenantId,
          vendor.id,
          input.sku.trim(),
          input.name.trim(),
          input.category.trim(),
          input.description?.trim() ?? null,
          input.pricingMode,
          input.unitPrice ?? null,
          input.minOrderQty ?? 1,
          input.unitLabel?.trim() || 'unit',
          qty,
          isService,
          Boolean(input.syncFromInventory),
          effectiveStatus,
        ],
      );
      await this.refreshVendorBadges(tx, tenantId);
      return rows[0]!;
    });
  }

  async searchDirectory(
    buyerTenantId: string,
    filters: {
      q?: string;
      category?: string;
      state?: string;
      minRating?: number;
      sort?: VendorSortOption;
    },
  ) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
      const cfgQ = await tx.query<{
        relevance_weight: number;
        rating_weight: number;
        response_weight: number;
        reliability_weight: number;
        tier_weight: number;
      }>(`SELECT * FROM vendor_ranking_config WHERE id = 1`);
      const weights: VendorRankingWeights = cfgQ.rows[0]
        ? {
            relevanceWeight: cfgQ.rows[0].relevance_weight,
            ratingWeight: cfgQ.rows[0].rating_weight,
            responseWeight: cfgQ.rows[0].response_weight,
            reliabilityWeight: cfgQ.rows[0].reliability_weight,
            tierWeight: cfgQ.rows[0].tier_weight,
          }
        : DEFAULT_VENDOR_RANKING_WEIGHTS;

      const clauses: string[] = [
        `vp.published = true`,
        `vp.verification_status = 'approved'`,
        `vp.subscription_status IN ('active', 'grace')`,
        `vp.compliance_restricted = false`,
        `EXISTS (
           SELECT 1 FROM vendor_products p
            WHERE p.vendor_id = vp.id
              AND p.status = 'published'
              AND p.restricted = false
              AND (p.is_service = true OR p.available_qty > 0)
         )`,
      ];
      const params: unknown[] = [];
      const queryText = filters.q?.trim() ?? '';
      if (queryText) {
        params.push(`%${queryText}%`);
        clauses.push(
          `(vp.trading_name ILIKE $${params.length} OR vp.category ILIKE $${params.length} OR EXISTS (
              SELECT 1 FROM vendor_products p2
               WHERE p2.vendor_id = vp.id AND p2.status = 'published' AND p2.name ILIKE $${params.length}
           ))`,
        );
      }
      if (filters.category?.trim()) {
        params.push(filters.category.trim());
        clauses.push(`vp.category ILIKE $${params.length}`);
      }
      if (filters.state?.trim()) {
        params.push(`%${filters.state.trim()}%`);
        clauses.push(`vp.state ILIKE $${params.length}`);
      }
      if (filters.minRating && filters.minRating > 0) {
        params.push(filters.minRating);
        clauses.push(`vp.rating_avg >= $${params.length}`);
      }

      const { rows } = await tx.query<
        VendorProfileRow & {
          available_product_count: number;
          already_supplier: boolean;
          min_price_kobo: string | null;
          total_enquiries: number;
          responded_enquiries: number;
          created_at: string;
        }
      >(
        `SELECT vp.*,
                (SELECT COUNT(*)::int FROM vendor_products p
                  WHERE p.vendor_id = vp.id AND p.status = 'published' AND p.restricted = false
                    AND (p.is_service = true OR p.available_qty > 0)) AS available_product_count,
                (SELECT MIN(p.unit_price)::text FROM vendor_products p
                  WHERE p.vendor_id = vp.id AND p.status = 'published' AND p.restricted = false
                    AND p.unit_price IS NOT NULL AND (p.is_service = true OR p.available_qty > 0)) AS min_price_kobo,
                (SELECT COUNT(*)::int FROM vendor_enquiries e WHERE e.vendor_id = vp.id) AS total_enquiries,
                (SELECT COUNT(*)::int FROM vendor_enquiries e WHERE e.vendor_id = vp.id AND e.status IN ('responded', 'accepted', 'declined', 'closed')) AS responded_enquiries,
                EXISTS (SELECT 1 FROM vendor_supplier_links l
                         WHERE l.tenant_id = $${params.length + 1} AND l.vendor_id = vp.id) AS already_supplier
           FROM vendor_profiles vp
          WHERE ${clauses.join(' AND ')}
          LIMIT 100`,
        [...params, buyerTenantId],
      );

      const enriched = rows.map((r) => {
        const responseRatePct =
          r.total_enquiries > 0
            ? Math.round((r.responded_enquiries / r.total_enquiries) * 100)
            : 100;
        const relevanceScore = queryText
          ? r.trading_name.toLowerCase().includes(queryText.toLowerCase())
            ? 1
            : 0.7
          : 0.5;
        const reliabilityScore = Math.min(1, 0.5 + r.review_count * 0.1);
        const rankingScore = scoreVendorForRanking(
          {
            relevanceScore,
            ratingAvg: Number(r.rating_avg),
            responseRatePct,
            reliabilityScore,
            tier: r.tier,
          },
          weights,
        );
        return { ...r, ranking_score: rankingScore };
      });

      const sort = filters.sort ?? 'recommended';
      enriched.sort((a, b) => {
        switch (sort) {
          case 'rating_desc':
            return Number(b.rating_avg) - Number(a.rating_avg) || b.review_count - a.review_count;
          case 'newest':
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          case 'name_asc':
            return a.trading_name.localeCompare(b.trading_name);
          case 'price_asc': {
            const pa = a.min_price_kobo ? BigInt(a.min_price_kobo) : BigInt('999999999999999');
            const pb = b.min_price_kobo ? BigInt(b.min_price_kobo) : BigInt('999999999999999');
            return pa < pb ? -1 : pa > pb ? 1 : 0;
          }
          case 'price_desc': {
            const pa = a.min_price_kobo ? BigInt(a.min_price_kobo) : 0n;
            const pb = b.min_price_kobo ? BigInt(b.min_price_kobo) : 0n;
            return pb < pa ? -1 : pb > pa ? 1 : 0;
          }
          case 'recommended':
          default:
            return Number(b.featured) - Number(a.featured) || b.ranking_score - a.ranking_score;
        }
      });

      return { vendors: enriched.slice(0, 60), weights };
    });
  }

  async addToSuppliers(buyerTenantId: string, vendorId: string) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
      const existing = await tx.query<{ contact_id: string }>(
        `SELECT contact_id FROM vendor_supplier_links WHERE tenant_id = $1 AND vendor_id = $2`,
        [buyerTenantId, vendorId],
      );
      if (existing.rows[0]) {
        return { contactId: existing.rows[0].contact_id, alreadyLinked: true };
      }

      const { rows: vendors } = await tx.query<VendorProfileRow>(
        `SELECT * FROM vendor_profiles WHERE id = $1`,
        [vendorId],
      );
      const v = vendors[0];
      if (!v) throw new DomainError('NOT_FOUND', 404, 'Vendor not found or not currently visible.');

      const contactId = randomUUID();
      await tx.query(
        `INSERT INTO contacts (id, tenant_id, name, email, phone, address, is_customer, is_supplier)
         VALUES ($1, $2, $3, $4, $5, $6, false, true)`,
        [
          contactId,
          buyerTenantId,
          v.trading_name,
          v.contact_email,
          v.contact_phone ?? v.whatsapp_phone,
          [v.address, v.state].filter(Boolean).join(', ') || null,
        ],
      );
      await tx.query(
        `INSERT INTO vendor_supplier_links (tenant_id, vendor_id, contact_id) VALUES ($1, $2, $3)`,
        [buyerTenantId, vendorId, contactId],
      );
      return { contactId, alreadyLinked: false };
    });
  }

  async createEnquiry(
    buyerTenantId: string,
    userId: string,
    vendorId: string,
    input: { quantity: number; deliveryLocation?: string; message: string; productId?: string },
  ) {
    const made = await this.db.forTenant(buyerTenantId, async (tx) => {
      const { rows: vendors } = await tx.query<{
        id: string;
        tenant_id: string;
        trading_name: string;
      }>(`SELECT id, tenant_id, trading_name FROM vendor_profiles WHERE id = $1`, [vendorId]);
      const v = vendors[0];
      if (!v) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      if (v.tenant_id === buyerTenantId) {
        throw new DomainError(
          'FORBIDDEN',
          403,
          'You cannot send a quotation request to your own organisation.',
        );
      }
      const { rows: orgs } = await tx.query<{
        name: string;
        phone: string | null;
        email: string | null;
      }>(`SELECT name, phone, email FROM tenants WHERE id = $1`, [buyerTenantId]);
      const org = orgs[0];
      const { rows } = await tx.query<{ id: string; status: string }>(
        `INSERT INTO vendor_enquiries (
           buyer_tenant_id, vendor_tenant_id, vendor_id, product_id, buyer_name, buyer_contact,
           quantity, delivery_location, message, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, status`,
        [
          buyerTenantId,
          v.tenant_id,
          v.id,
          input.productId ?? null,
          org?.name ?? 'Barakah Business',
          org?.phone ?? org?.email ?? null,
          Math.max(1, Math.floor(input.quantity || 1)),
          input.deliveryLocation?.trim() ?? null,
          input.message.trim(),
          userId,
        ],
      );
      return {
        enquiry: rows[0]!,
        vendorTenantId: v.tenant_id,
        vendorName: v.trading_name,
        buyerName: org?.name ?? 'A Barakah business',
      };
    });

    const qty = Math.max(1, Math.floor(input.quantity || 1));
    await this.notifyQuotation(made.vendorTenantId, this.sellerTeam, {
      title: `New quotation request from ${made.buyerName}`,
      body: `${made.buyerName} asked for a quotation (quantity ${qty}): ${input.message.trim()}`,
      link: '/vendor?tab=enquiries',
      enquiryId: made.enquiry.id,
    });
    await this.notifyQuotation(buyerTenantId, this.buyerContact(userId), {
      title: `Quotation request sent to ${made.vendorName}`,
      body: `We will let you know when ${made.vendorName} sends their quotation.`,
      link: '/accounting/vendors?tab=quotations',
      enquiryId: made.enquiry.id,
    });
    return made.enquiry;
  }

  async listEnquiries(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: incoming } = await tx.query<{
        id: string;
        vendor_id: string;
        buyer_tenant_id: string;
        buyer_name: string;
        buyer_contact: string | null;
        quantity: number;
        delivery_location: string | null;
        message: string;
        quoted_amount: string | null;
        vendor_reply: string | null;
        status: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, vendor_id, buyer_tenant_id, buyer_name, buyer_contact, quantity,
                delivery_location, message, quoted_amount::text, vendor_reply, status,
                created_at::text, updated_at::text
           FROM vendor_enquiries
          WHERE vendor_tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 100`,
        [tenantId],
      );

      const { rows: outgoing } = await tx.query<{
        id: string;
        vendor_id: string;
        vendor_name: string;
        quantity: number;
        delivery_location: string | null;
        message: string;
        quoted_amount: string | null;
        vendor_reply: string | null;
        status: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT e.id, e.vendor_id, vp.trading_name AS vendor_name, e.quantity,
                e.delivery_location, e.message, e.quoted_amount::text, e.vendor_reply, e.status,
                e.created_at::text, e.updated_at::text
           FROM vendor_enquiries e
           JOIN vendor_profiles vp ON vp.id = e.vendor_id
          WHERE e.buyer_tenant_id = $1
          ORDER BY e.created_at DESC
          LIMIT 100`,
        [tenantId],
      );

      return { incoming, outgoing };
    });
  }

  async updateEnquiry(tenantId: string, enquiryId: string, input: UpdateVendorEnquiryInput) {
    return this.db
      .forTenant(tenantId, async (tx) => {
        const q = await tx.query<{
          id: string;
          buyer_tenant_id: string;
          vendor_tenant_id: string;
          status: string;
          buyer_name: string;
          created_by: string | null;
          vendor_name: string;
        }>(
          `SELECT e.id, e.buyer_tenant_id, e.vendor_tenant_id, e.status, e.buyer_name,
                  e.created_by, vp.trading_name AS vendor_name
             FROM vendor_enquiries e
             JOIN vendor_profiles vp ON vp.id = e.vendor_id
            WHERE e.id = $1
              FOR UPDATE OF e`,
          [enquiryId],
        );
        const row = q.rows[0];
        if (!row) throw new DomainError('NOT_FOUND', 404, 'Quotation request not found.');

        const isSeller = row.vendor_tenant_id === tenantId;
        const isBuyer = row.buyer_tenant_id === tenantId;

        if (input.status === 'viewed' || input.status === 'responded') {
          if (!isSeller)
            throw new DomainError(
              'FORBIDDEN',
              403,
              'Only the vendor can respond to this quotation.',
            );
          if (input.status === 'viewed' && row.status !== 'new') {
            throw new DomainError('INVALID_STATE', 409, 'Only new enquiries can be marked viewed.');
          }
          if (
            input.status === 'responded' &&
            !['new', 'viewed', 'responded'].includes(row.status)
          ) {
            throw new DomainError(
              'INVALID_STATE',
              409,
              `Cannot respond to a ${row.status} quotation.`,
            );
          }
        } else if (input.status === 'accepted' || input.status === 'declined') {
          if (!isBuyer)
            throw new DomainError(
              'FORBIDDEN',
              403,
              'Only the buyer can accept or decline a quotation.',
            );
          if (row.status !== 'responded') {
            throw new DomainError(
              'INVALID_STATE',
              409,
              'Wait for the vendor to respond before accepting or declining.',
            );
          }
        } else if (input.status === 'closed') {
          if (!isSeller && !isBuyer) throw new DomainError('FORBIDDEN', 403, 'Not authorized.');
          if (row.status === 'closed') {
            throw new DomainError('INVALID_STATE', 409, 'Quotation is already closed.');
          }
        }

        await tx.query(
          `UPDATE vendor_enquiries
            SET status = $2,
                quoted_amount = COALESCE($3::bigint, quoted_amount),
                vendor_reply = COALESCE($4, vendor_reply),
                updated_at = now()
          WHERE id = $1`,
          [enquiryId, input.status, input.quotedAmountKobo ?? null, input.reply ?? null],
        );
        return {
          id: enquiryId,
          status: input.status,
          vendorTenantId: row.vendor_tenant_id,
          row,
          quoted: input.quotedAmountKobo ?? null,
        };
      })
      .then(async (res) => {
        await this.db.forTenant(res.vendorTenantId, async (sellerTx) => {
          await this.refreshVendorBadges(sellerTx, res.vendorTenantId);
        });
        if (res.status === 'responded') {
          const { row } = res;
          const amount = res.quoted ? ` for ${nairaOf(res.quoted)}` : '';
          await this.notifyQuotation(row.buyer_tenant_id, this.buyerContact(row.created_by), {
            title: `${row.vendor_name} sent you a quotation${amount}`,
            body: input.reply?.trim() || 'Open it to accept or decline.',
            link: '/accounting/vendors?tab=quotations',
            enquiryId: res.id,
          });
          await this.notifyQuotation(row.vendor_tenant_id, this.sellerTeam, {
            title: `Quotation sent to ${row.buyer_name}${amount}`,
            body: `${row.buyer_name} has been told and can now accept or decline it.`,
            link: '/vendor?tab=enquiries',
            enquiryId: res.id,
          });
        }
        return { id: res.id, status: res.status };
      });
  }

  async createReview(
    buyerTenantId: string,
    userId: string,
    vendorId: string,
    input: CreateVendorReviewInput,
  ) {
    return this.db
      .forTenant(buyerTenantId, async (tx) => {
        const vpQ = await tx.query<{ id: string; tenant_id: string }>(
          `SELECT id, tenant_id FROM vendor_profiles WHERE id = $1`,
          [vendorId],
        );
        const vp = vpQ.rows[0];
        if (!vp) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
        if (vp.tenant_id === buyerTenantId) {
          throw new DomainError('FORBIDDEN', 403, 'Self-reviews are prohibited.');
        }

        // Verify eligible transaction
        let verified = false;
        if (input.sourceType === 'quotation') {
          const eq = await tx.query(
            `SELECT 1 FROM vendor_enquiries
            WHERE id = $1 AND buyer_tenant_id = $2 AND vendor_id = $3 AND status IN ('accepted', 'closed')`,
            [input.sourceId, buyerTenantId, vendorId],
          );
          verified = (eq.rowCount ?? 0) > 0;
        } else if (input.sourceType === 'bill') {
          const bq = await tx.query(
            `SELECT 1 FROM bills b
             JOIN vendor_supplier_links l ON l.tenant_id = b.tenant_id AND l.contact_id = b.contact_id
            WHERE b.id = $1 AND l.vendor_id = $2 AND b.status = 'posted'`,
            [input.sourceId, vendorId],
          );
          verified = (bq.rowCount ?? 0) > 0;
        } else if (input.sourceType === 'receipt') {
          const rq = await tx.query(
            `SELECT 1 FROM receipts r
             JOIN vendor_supplier_links l ON l.tenant_id = r.tenant_id AND l.contact_id = r.contact_id
            WHERE r.id = $1 AND l.vendor_id = $2`,
            [input.sourceId, vendorId],
          );
          verified = (rq.rowCount ?? 0) > 0;
        }

        if (!verified) {
          throw new DomainError(
            'UNVERIFIED_TRANSACTION',
            409,
            'Reviews require a verified posted bill, receipt, or accepted quotation with this vendor.',
          );
        }

        const overall = computeReviewAverage({
          productQuality: input.productQuality,
          deliveryTimeliness: input.deliveryTimeliness,
          pricingFairness: input.pricingFairness,
          communication: input.communication,
          orderAccuracy: input.orderAccuracy,
        });

        let reviewId: string;
        try {
          const ins = await tx.query<{ id: string }>(
            `INSERT INTO vendor_reviews (
             tenant_id, vendor_id, vendor_tenant_id, source_type, source_id,
             product_quality, delivery_timeliness, pricing_fairness, communication, order_accuracy,
             overall_rating, comment, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           RETURNING id`,
            [
              buyerTenantId,
              vendorId,
              vp.tenant_id,
              input.sourceType,
              input.sourceId,
              input.productQuality,
              input.deliveryTimeliness,
              input.pricingFairness,
              input.communication,
              input.orderAccuracy,
              overall,
              input.comment,
              userId,
            ],
          );
          reviewId = ins.rows[0]!.id;
        } catch (e) {
          if ((e as { code?: string }).code === '23505') {
            throw new DomainError(
              'CONFLICT',
              409,
              'A review has already been submitted for this transaction.',
            );
          }
          throw e;
        }

        await this.audit.record(tx, {
          module: 'org',
          action: 'vendor.review_submitted',
          category: 'data',
          entityType: 'vendor_review',
          entityId: reviewId,
          changes: { vendorId: { to: vendorId }, overallRating: { to: overall } },
        });

        return { id: reviewId, overallRating: overall, vendorTenantId: vp.tenant_id };
      })
      .then(async (res) => {
        await this.db.forTenant(res.vendorTenantId, async (sellerTx) => {
          await sellerTx.query(
            `UPDATE vendor_profiles vp
              SET rating_avg = COALESCE((SELECT ROUND(AVG(overall_rating), 2) FROM vendor_reviews r WHERE r.vendor_id = vp.id AND r.status = 'published'), 0),
                  review_count = (SELECT COUNT(*)::int FROM vendor_reviews r WHERE r.vendor_id = vp.id AND r.status = 'published'),
                  updated_at = now()
            WHERE vp.id = $1`,
            [vendorId],
          );
          await this.refreshVendorBadges(sellerTx, res.vendorTenantId);
        });
        return { id: res.id, overallRating: res.overallRating };
      });
  }

  /**
   * A listed vendor's catalogue, as any business browsing the Vendor Database sees it: only published, unrestricted
   * products, and only from a vendor the directory itself would show.
   */
  async vendorCatalogue(buyerTenantId: string, vendorId: string) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
      const vendor = (
        await tx.query(
          `SELECT vp.id, vp.trading_name, vp.category, vp.state, vp.description,
                  vp.contact_phone, vp.contact_email
             FROM vendor_profiles vp
            WHERE vp.id = $1
              AND vp.published = true
              AND vp.verification_status = 'approved'
              AND vp.subscription_status IN ('active', 'grace')
              AND vp.compliance_restricted = false`,
          [vendorId],
        )
      ).rows[0];
      if (!vendor) throw new DomainError('VENDOR_NOT_FOUND', 404, 'That vendor is not listed');
      const products = (
        await tx.query(
          `SELECT id, sku, name, category, description, pricing_mode,
                  unit_price::text AS unit_price, price_max::text AS price_max, currency,
                  min_order_qty, unit_label, available_qty, is_service
             FROM vendor_products
            WHERE vendor_id = $1 AND status = 'published' AND restricted = false
            ORDER BY (is_service OR available_qty > 0) DESC, lower(category), lower(name)
            LIMIT 500`,
          [vendorId],
        )
      ).rows;
      return {
        vendor,
        products: products.map((p) => ({
          id: p.id as string,
          sku: p.sku as string,
          name: p.name as string,
          category: p.category as string,
          description: (p.description as string | null) ?? null,
          pricingMode: p.pricing_mode as 'fixed' | 'range' | 'quote',
          unitPrice: (p.unit_price as string | null) ?? null,
          priceMax: (p.price_max as string | null) ?? null,
          currency: p.currency as string,
          minOrderQty: p.min_order_qty as number,
          unitLabel: p.unit_label as string,
          availableQty: p.available_qty as number,
          isService: p.is_service as boolean,
        })),
      };
    });
  }

  async listVendorReviews(tenantId: string, vendorId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        reviewer_name: string;
        source_type: string;
        product_quality: number;
        delivery_timeliness: number;
        pricing_fairness: number;
        communication: number;
        order_accuracy: number;
        overall_rating: string;
        comment: string;
        created_at: string;
      }>(
        `SELECT r.id, COALESCE(t.name, 'Verified Business') AS reviewer_name, r.source_type,
                r.product_quality, r.delivery_timeliness, r.pricing_fairness, r.communication,
                r.order_accuracy, r.overall_rating::text, r.comment, r.created_at::text
           FROM vendor_reviews r
           LEFT JOIN tenants t ON t.id = r.tenant_id
          WHERE r.vendor_id = $1 AND r.status = 'published'
          ORDER BY r.created_at DESC
          LIMIT 50`,
        [vendorId],
      );
      return { reviews: rows };
    });
  }

  async createComplaint(
    buyerTenantId: string,
    userId: string,
    vendorId: string,
    input: CreateVendorComplaintInput,
  ) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
      const vpQ = await tx.query<{ id: string; tenant_id: string }>(
        `SELECT id, tenant_id FROM vendor_profiles WHERE id = $1`,
        [vendorId],
      );
      const vp = vpQ.rows[0];
      if (!vp) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      if (vp.tenant_id === buyerTenantId) {
        throw new DomainError(
          'FORBIDDEN',
          403,
          'You cannot file a complaint against your own business.',
        );
      }
      const { rows } = await tx.query<{ id: string; status: string }>(
        `INSERT INTO vendor_complaints (
           tenant_id, vendor_id, vendor_tenant_id, category, description, evidence_reference, raised_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, status`,
        [
          buyerTenantId,
          vendorId,
          vp.tenant_id,
          input.category,
          input.description,
          input.evidenceReference ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'vendor.complaint_filed',
        category: 'data',
        entityType: 'vendor_complaint',
        entityId: rows[0]!.id,
        changes: { vendorId: { to: vendorId }, category: { to: input.category } },
      });
      return rows[0]!;
    });
  }

  async getAnalytics(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const vpQ = await tx.query<VendorProfileRow>(
        `SELECT * FROM vendor_profiles WHERE tenant_id = $1`,
        [tenantId],
      );
      const vp = vpQ.rows[0];
      if (!vp) throw new DomainError('NOT_FOUND', 404, 'Vendor profile not found.');

      const eqQ = await tx.query<{
        total: number;
        responded: number;
        accepted: number;
      }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status IN ('responded', 'accepted', 'declined', 'closed'))::int AS responded,
                COUNT(*) FILTER (WHERE status IN ('accepted', 'closed'))::int AS accepted
           FROM vendor_enquiries WHERE vendor_id = $1`,
        [vp.id],
      );
      const eq = eqQ.rows[0]!;
      const responseRatePct = eq.total > 0 ? Math.round((eq.responded / eq.total) * 100) : 100;

      const revQ = await tx.query<{
        cnt: number;
        avg_all: string | null;
        q: string | null;
        d: string | null;
        p: string | null;
        c: string | null;
        a: string | null;
      }>(
        `SELECT COUNT(*)::int AS cnt,
                ROUND(AVG(overall_rating), 2)::text AS avg_all,
                ROUND(AVG(product_quality), 2)::text AS q,
                ROUND(AVG(delivery_timeliness), 2)::text AS d,
                ROUND(AVG(pricing_fairness), 2)::text AS p,
                ROUND(AVG(communication), 2)::text AS c,
                ROUND(AVG(order_accuracy), 2)::text AS a
           FROM vendor_reviews WHERE vendor_id = $1 AND status = 'published'`,
        [vp.id],
      );
      const rev = revQ.rows[0]!;

      const syncQ = await tx.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM vendor_products WHERE vendor_id = $1 AND sync_from_inventory = true`,
        [vp.id],
      );

      return {
        profileViews: vp.profile_views,
        enquiryTotal: eq.total,
        respondedCount: eq.responded,
        acceptedCount: eq.accepted,
        responseRatePct,
        conversionRatePct: eq.total > 0 ? Math.round((eq.accepted / eq.total) * 100) : 0,
        ratingAvg: Number(rev.avg_all ?? vp.rating_avg),
        reviewCount: rev.cnt,
        criterionAverages: {
          productQuality: Number(rev.q ?? 0),
          deliveryTimeliness: Number(rev.d ?? 0),
          pricingFairness: Number(rev.p ?? 0),
          communication: Number(rev.c ?? 0),
          orderAccuracy: Number(rev.a ?? 0),
        },
        syncedProductCount: syncQ.rows[0]?.cnt ?? 0,
        earnedBadges: vp.badges,
        featured: vp.featured,
      };
    });
  }

  async upgradeToErp(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const vpQ = await tx.query<{ id: string; vendor_only: boolean }>(
        `SELECT id, vendor_only FROM vendor_profiles WHERE tenant_id = $1`,
        [tenantId],
      );
      if (!vpQ.rows[0]) {
        throw new DomainError('NOT_FOUND', 404, 'Vendor profile not found.');
      }
      await tx.query(
        `UPDATE vendor_profiles SET vendor_only = false, updated_at = now() WHERE tenant_id = $1`,
        [tenantId],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'vendor.upgraded_to_erp',
        category: 'data',
        entityType: 'vendor_profile',
        entityId: vpQ.rows[0].id,
      });
      return { ok: true, vendorOnly: false, preservedVendorId: vpQ.rows[0].id };
    });
  }

  private async hasActiveErpSubscription(
    tx: Parameters<DbService['forTenant']>[1] extends (tx: infer T) => unknown ? T : never,
  ): Promise<boolean> {
    const subQ = await tx.query<{ status: string }>(
      `SELECT status FROM subscriptions WHERE status IN ('active', 'trialing') LIMIT 1`,
    );
    return (subQ.rowCount ?? 0) > 0;
  }

  private async refreshVendorBadges(
    tx: Parameters<DbService['forTenant']>[1] extends (tx: infer T) => unknown ? T : never,
    tenantId: string,
  ): Promise<void> {
    const vpQ = await tx.query<{
      id: string;
      verification_status: string;
      rating_avg: string;
      review_count: number;
    }>(
      `SELECT id, verification_status, rating_avg::text, review_count FROM vendor_profiles WHERE tenant_id = $1`,
      [tenantId],
    );
    const vp = vpQ.rows[0];
    if (!vp) return;

    const eqQ = await tx.query<{ total: number; responded: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('responded', 'accepted', 'declined', 'closed'))::int AS responded
         FROM vendor_enquiries WHERE vendor_id = $1`,
      [vp.id],
    );
    const eq = eqQ.rows[0]!;
    const responseRatePct = eq.total > 0 ? Math.round((eq.responded / eq.total) * 100) : 0;

    const stkQ = await tx.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM vendor_products
        WHERE vendor_id = $1 AND sync_from_inventory = true AND status = 'published' AND available_qty > 0`,
      [vp.id],
    );

    const badges = computeEarnedBadges({
      kycApproved: vp.verification_status === 'approved',
      ratingAvg: Number(vp.rating_avg),
      reviewCount: vp.review_count,
      responseRatePct,
      verifiedStockCount: stkQ.rows[0]?.cnt ?? 0,
    });

    await tx.query(
      `UPDATE vendor_profiles SET badges = $2::text[], updated_at = now() WHERE id = $1`,
      [vp.id, badges],
    );
  }
}

/** ₦1,234.50 from a kobo amount, for notification text. */
function nairaOf(kobo: string | number | bigint): string {
  const k = BigInt(kobo);
  const naira = k / 100n;
  const rest = (k < 0n ? -k : k) % 100n;
  return `₦${naira.toLocaleString('en-NG')}.${rest.toString().padStart(2, '0')}`;
}
