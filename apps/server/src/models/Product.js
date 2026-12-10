// Products — DATABASE_SCHEMA.md §5. Price/stock live on the variant (§6);
// the product holds the shared commercial data.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const imageSchema = new Schema(
  {
    key: { type: String, default: '' },
    url: { type: String, default: '' },
    alt: { type: String, default: '' },
    sortOrder: { type: Number, default: 0 },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    storeId: { type: Schema.Types.ObjectId, ref: 'Store', default: null },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    description: { type: String, default: '', maxlength: 5000 },
    category: { type: String, trim: true, maxlength: 100, default: null },
    images: { type: [imageSchema], default: [] },
    status: { type: String, enum: ['active', 'draft', 'archived'], default: 'draft' },
    tags: { type: [String], default: [] },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

productSchema.index({ workspaceId: 1, slug: 1 }, { unique: true, name: 'products_workspace_slug_unique' });
productSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'products_workspace_status_created' },
);
productSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'products_workspace_created' });
productSchema.index({ workspaceId: 1, name: 'text', slug: 'text' }, { name: 'products_workspace_text' });

export default mongoose.model('Product', productSchema);
