// Stores — DATABASE_SCHEMA.md §4. A sales channel inside a workspace.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const storeSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    type: {
      type: String,
      enum: ['website', 'youcan', 'shopify', 'instagram', 'whatsapp', 'manual', 'other'],
      required: true,
      default: 'website',
    },
    slug: { type: String, required: true, lowercase: true, trim: true },
    integrationId: { type: Schema.Types.ObjectId, ref: 'Integration', default: null },
    url: { type: String, default: null, trim: true },
    currency: { type: String, default: 'MAD' },
    isDefault: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

storeSchema.index({ workspaceId: 1, slug: 1 }, { unique: true, name: 'stores_workspace_slug_unique' });
storeSchema.index({ workspaceId: 1, status: 1 }, { name: 'stores_workspace_status' });
storeSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'stores_workspace_created' });

export default mongoose.model('Store', storeSchema);
