import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import Anthropic from '@anthropic-ai/sdk';
import cloudinary from 'cloudinary';
import db from './db.js';

dotenv.config();

// Initialize Express App
const app = express();
const PORT = process.env.PORT || 5000;

// Configure CORS to allow access from any domain (crucial for local testing and Vercel/Lovable integration)
app.use(cors());
app.use(express.json());

// Configure Cloudinary
if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  console.log("✅ Cloudinary configured successfully.");
} else {
  console.warn("⚠️ Cloudinary credentials not fully configured in env. Image deletion will be skipped.");
}

// Initialize Claude client if API key is provided
let anthropicClient = null;
if (process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY !== 'your_anthropic_api_key_here') {
  anthropicClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  console.log("✅ Claude Anthropic client initialized.");
} else {
  console.warn("⚠️ ANTHROPIC_API_KEY is not configured. Server will return mock analysis results for testing.");
}

// Simple authentication middleware helper
const authMiddleware = (req, res, next) => {
  // In a production app, we would verify a JWT token.
  // For development and testing, we check headers, but fall back to a guest user ID so it never crashes.
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    req.user = { id: 'auth_user_123' }; // Mock authenticated user
  } else {
    req.user = { id: 'guest_user' }; // Fallback guest user
  }
  next();
};

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// 1. Health check route
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date(),
    database: db.isFallback() ? 'in-memory-fallback' : 'postgresql-active',
    ai_mode: anthropicClient ? 'claude-api' : 'mock-mode'
  });
});

// 2. Skin Analysis Endpoint (The core request)
app.post('/analyze-skin', authMiddleware, async (req, res) => {
  const { imageUrl } = req.body;

  if (!imageUrl) {
    return res.status(400).json({ error: 'Image URL is required' });
  }

  try {
    let result;

    if (!anthropicClient) {
      // Fallback/Mock Mode if API key is missing (for local testing/dev speed)
      console.log("ℹ️ Simulating skin analysis for image:", imageUrl);
      
      // Simulate slight delay
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      result = {
        skin_tone: "medium",
        skin_type: "combination",
        concerns: ["acne", "oiliness"],
        recommended_colors: ["Warm Beige", "Rust Orange", "Olive Green", "Terracotta", "Navy"],
        avoid_colors: ["Neon Yellow", "Cool Pink"]
      };
    } else {
      // Live Mode calling Claude
      console.log("🚀 Requesting Claude image analysis for:", imageUrl);
      const response = await anthropicClient.messages.create({
        model: 'claude-3-5-sonnet-20241022',
        max_tokens: 500,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'url', url: imageUrl }
            },
            {
              type: 'text',
              text: `Look at this face photo and return ONLY a JSON object:
{
  "skin_tone": "fair|light|medium|tan|deep",
  "skin_type": "oily|dry|combination|sensitive|normal",
  "concerns": ["max 2 from: acne, dark_spots, redness, dryness, oiliness, uneven_tone"],
  "recommended_colors": ["5 color names that suit this skin tone"],
  "avoid_colors": ["2 color names to avoid"]
}
Return nothing else. No markdown. No explanation.`
            }
          ]
        }]
      });

      // Parse the AI response
      const rawText = response.content[0].text.trim();
      result = JSON.parse(rawText);
    }

    // Delete photo from Cloudinary immediately if it is a Cloudinary URL and keys are configured
    if (imageUrl.includes('cloudinary.com')) {
      try {
        const publicId = imageUrl.split('/').pop().split('.')[0];
        if (process.env.CLOUDINARY_API_KEY) {
          await cloudinary.v2.uploader.destroy(publicId);
          console.log(`🗑️ Deleted image ${publicId} from Cloudinary.`);
        } else {
          console.log(`ℹ️ Skipping Cloudinary delete: No API keys configured.`);
        }
      } catch (cloudinaryError) {
        console.error("⚠️ Failed to delete image from Cloudinary:", cloudinaryError.message);
      }
    }

    // Save result to database (Postgres pool or memory fallback)
    await db.query(
      `INSERT INTO skin_profiles 
       (user_id, skin_tone, skin_type, concerns, recommended_colors)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET
       skin_tone=$2, skin_type=$3, concerns=$4, recommended_colors=$5`,
      [
        req.user.id, 
        result.skin_tone, 
        result.skin_type,
        result.concerns, 
        result.recommended_colors
      ]
    );

    console.log("✅ Skin profile saved successfully for user:", req.user.id);
    res.json(result);

  } catch (error) {
    console.error("❌ Skin analysis failed:", error);
    res.status(500).json({ error: 'Analysis failed. Please try again.' });
  }
});

// 3. Get Saved Profile Endpoint
app.get('/profile', authMiddleware, async (req, res) => {
  try {
    const resDb = await db.query(
      `SELECT skin_tone, skin_type, concerns, recommended_colors, created_at 
       FROM skin_profiles 
       WHERE user_id = $1`,
      [req.user.id]
    );

    if (resDb.rows.length === 0) {
      return res.status(404).json({ error: 'No skin profile found for this user' });
    }

    res.json(resDb.rows[0]);
  } catch (error) {
    console.error("❌ Failed to fetch skin profile:", error);
    res.status(500).json({ error: 'Failed to retrieve profile' });
  }
});

// Start Server
app.listen(PORT, () => {
  console.log(`\n🚀 StyleSense server running on http://localhost:${PORT}`);
  console.log(`🟢 Access http://localhost:${PORT}/health to check server status\n`);
});
