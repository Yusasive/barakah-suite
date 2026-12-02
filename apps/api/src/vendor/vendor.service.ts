import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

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
  state: string | null;
  lga: string | null;
  address: string | null;
  stock_source: string;
  tier: string;
  subscription_status: string;
  verification_status: string;
  compliance_restricted: boolean;
  published: boolean;
  featured: boolean;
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
  ) {}

  /** Seller view: my vendor profile, catalogue, KPIs, and incoming enquiries. */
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
        status: string;
        created_at: string;
      }>(
        `SELECT id, buyer_name, buyer_contact, quantity, delivery_location, message, status, created_at::text
           FROM vendor_enquiries
          WHERE vendor_tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 50`,
        [tenantId],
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
      };
    });
  }

  /** "Become a Vendor": activates Vendor Network membership on the existing organisation (zero duplicate org). */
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
      tier: 'basic' | 'standard' | 'premium';
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      // Reuse approved KYC if all 6 mandatory criteria are already approved
      const kycQ = await tx.query<{ approved_cnt: number }>(
        `SELECT COUNT(*)::int AS approved_cnt FROM kyc_verifications WHERE status = 'approved'`,
      );
      const verificationStatus = (kycQ.rows[0]?.approved_cnt ?? 0) >= 6 ? 'approved' : 'pending';
      const code = `VND-${Math.floor(100000 + Math.random() * 900000)}`;

      const { rows } = await tx.query<VendorProfileRow>(
        `INSERT INTO vendor_profiles (
           tenant_id, vendor_code, trading_name, business_type, category, description,
           contact_phone, whatsapp_phone, contact_email, state, address,
           tier, subscription_status, verification_status, published, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, true, $14)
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
          userId,
        ],
      );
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

  /** Add or update a vendor catalogue product (auto-hides zero-stock physical items per QA-05). */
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
      // QA-05: Zero-stock physical items automatically hide from public discovery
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
      return rows[0]!;
    });
  }

  /** Buyer view (Accounting > Suppliers > Vendor Database): strictly visible, verified, in-stock vendors. */
  async searchDirectory(
    buyerTenantId: string,
    filters: { q?: string; category?: string; state?: string; minRating?: number },
  ) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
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
      if (filters.q?.trim()) {
        params.push(`%${filters.q.trim()}%`);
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
        VendorProfileRow & { available_product_count: number; already_supplier: boolean }
      >(
        `SELECT vp.*,
                (SELECT COUNT(*)::int FROM vendor_products p
                  WHERE p.vendor_id = vp.id AND p.status = 'published' AND p.restricted = false
                    AND (p.is_service = true OR p.available_qty > 0)) AS available_product_count,
                EXISTS (SELECT 1 FROM vendor_supplier_links l
                         WHERE l.tenant_id = $${params.length + 1} AND l.vendor_id = vp.id) AS already_supplier
           FROM vendor_profiles vp
          WHERE ${clauses.join(' AND ')}
          ORDER BY vp.featured DESC,
                   CASE vp.tier WHEN 'premium' THEN 3 WHEN 'standard' THEN 2 ELSE 1 END DESC,
                   vp.rating_avg DESC,
                   vp.updated_at DESC
          LIMIT 60`,
        [...params, buyerTenantId],
      );

      return { vendors: rows };
    });
  }

  /** One-click Add to Suppliers: deduplicated by vendor_id, creates zero accounting entries (QA-09). */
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
        `INSERT INTO contacts (id, tenant_id, kind, name, email, phone, address, notes)
         VALUES ($1, $2, 'supplier', $3, $4, $5, $6, $7)`,
        [
          contactId,
          buyerTenantId,
          v.trading_name,
          v.contact_email,
          v.contact_phone ?? v.whatsapp_phone,
          [v.address, v.state].filter(Boolean).join(', ') || null,
          `Added from Barakah Vendor Network (${v.vendor_code})`,
        ],
      );
      await tx.query(
        `INSERT INTO vendor_supplier_links (tenant_id, vendor_id, contact_id) VALUES ($1, $2, $3)`,
        [buyerTenantId, vendorId, contactId],
      );
      return { contactId, alreadyLinked: false };
    });
  }

  /** Buyer submits a quotation request to a visible vendor. */
  async createEnquiry(
    buyerTenantId: string,
    userId: string,
    vendorId: string,
    input: { quantity: number; deliveryLocation?: string; message: string },
  ) {
    return this.db.forTenant(buyerTenantId, async (tx) => {
      const { rows: vendors } = await tx.query<{ id: string; tenant_id: string }>(
        `SELECT id, tenant_id FROM vendor_profiles WHERE id = $1`,
        [vendorId],
      );
      const v = vendors[0];
      if (!v) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      const { rows: orgs } = await tx.query<{
        name: string;
        phone: string | null;
        email: string | null;
      }>(`SELECT name, phone, email FROM tenants WHERE id = $1`, [buyerTenantId]);
      const org = orgs[0];
      const { rows } = await tx.query<{ id: string; status: string }>(
        `INSERT INTO vendor_enquiries (
           buyer_tenant_id, vendor_tenant_id, vendor_id, buyer_name, buyer_contact,
           quantity, delivery_location, message, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, status`,
        [
          buyerTenantId,
          v.tenant_id,
          v.id,
          org?.name ?? 'Barakah Business',
          org?.phone ?? org?.email ?? null,
          Math.max(1, Math.floor(input.quantity || 1)),
          input.deliveryLocation?.trim() ?? null,
          input.message.trim(),
          userId,
        ],
      );
      return rows[0]!;
    });
  }
}
