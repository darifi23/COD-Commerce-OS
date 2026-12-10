// WhatsApp templates — stored per workspace. A template is a *local
// record* of a Meta-approved template (name + language + body); sending
// uses the provider's approved template, and the real Cloud API adapter
// will fail at Meta (error 132001) if the name/language is not approved
// there. `status` tracks the provider approval state as last known.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const whatsAppTemplateSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    language: { type: String, required: true, trim: true, maxlength: 20, default: 'en' },
    category: {
      type: String,
      enum: ['utility', 'marketing', 'authentication'],
      required: true,
      default: 'utility',
    },
    body: { type: String, required: true, maxlength: 5000 },
    variables: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      required: true,
      default: 'pending',
    },
    providerTemplateId: { type: String, default: null },
  },
  { timestamps: true },
);

whatsAppTemplateSchema.index(
  { workspaceId: 1, name: 1, language: 1 },
  { unique: true, name: 'wa_templates_workspace_name_lang_unique' },
);
whatsAppTemplateSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'wa_templates_workspace_created' });

export default mongoose.model('WhatsAppTemplate', whatsAppTemplateSchema);
