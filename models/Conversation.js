import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema(
  {
    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
      },
    ],

    isGroup: {
      type: Boolean,
      default: false,
    },

    groupName: {
      type: String,
      trim: true,
      default: "",
    },

    groupAdmin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    lastMessage: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null,
    },

    lastMessageAt: {
      type: Date,
      default: Date.now,
    },

    deletedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Main chat bootstrap and conversation listing index (single array field only).
conversationSchema.index({
  participants: 1,
  lastMessageAt: -1,
  _id: -1,
});

// Direct and group conversation lookup.
conversationSchema.index({
  isGroup: 1,
  participants: 1,
});

// Deleted conversation filtering.
conversationSchema.index({
  deletedBy: 1,
});

// Conversation sorting fallback.
conversationSchema.index({
  lastMessageAt: -1,
  _id: -1,
});

// Fast participant membership check for socket room authorization & access checks.
conversationSchema.index({
  _id: 1,
  participants: 1,
});

const Conversation =
  mongoose.models.Conversation ||
  mongoose.model("Conversation", conversationSchema);

export default Conversation;