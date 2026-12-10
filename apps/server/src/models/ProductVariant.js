// ProductVariants — DATABASE_SCHEMA.md §6. One buyable combination; the
// SKU is the unit of stock and the unit of cost. stockQuantity changes ONLY
// through productsService.adjustStock (atomic $inc + StockMovement row).
import mongoose from 'mongoose';

const { Schema } = mongoose;

const variantSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    attributes: {
      colour: { type: String, default: null },
      size: { type: String, default: null },
    },
    sellingPriceMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'sellingPriceMinor must be an integer' },
    },
    costPriceMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'costPriceMinor must be an integer' },
    },
    currency: { type: String, default: 'MAD' },
    stockQuantity: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: Number.isInteger, message: 'stockQuantity must be an integer' },
    },
    lowStockThreshold: { type: Number, min: 0, default: null },
    barcode: { type: String, default: null },
    weightGrams: { type: Number, min: 0, default: null },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

variantSchema.index({ workspaceId: 1, sku: 1 }, { unique: true, name: 'variants_workspace_sku_unique' });
variantSchema.index(
  { workspaceId: 1, productId: 1, status: 1 },
  { name: 'variants_workspace_product_status' },
);
variantSchema.index({ workspaceId: 1, stockQuantity: 1 }, { name: 'variants_workspace_stock' });
variantSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'variants_workspace_created' });

export default mongoose.model('ProductVariant', variantSchema);
