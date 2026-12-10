// StockMovements — DATABASE_SCHEMA.md §6.1. Every stock change is a row
// here with a reason; stockQuantity on the variant is only ever changed by
// the atomic $inc in productsService.adjustStock.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const stockMovementSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    delta: { type: Number, required: true, validate: Number.isInteger },
    quantityAfter: { type: Number, required: true, min: 0, validate: Number.isInteger },
    reason: {
      type: String,
      enum: [
        'order_created',
        'order_cancelled',
        'order_returned',
        'return_restock',
        'manual_adjustment',
        'restock',
        'damage',
        'correction',
      ],
      required: true,
    },
    referenceType: { type: String, default: null },
    referenceId: { type: Schema.Types.ObjectId, default: null },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, default: '', maxlength: 1000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

stockMovementSchema.index(
  { workspaceId: 1, variantId: 1, createdAt: -1 },
  { name: 'stock_moves_workspace_variant_created' },
);
stockMovementSchema.index({ workspaceId: 1, referenceId: 1 }, { name: 'stock_moves_workspace_reference' });

export default mongoose.model('StockMovement', stockMovementSchema);
