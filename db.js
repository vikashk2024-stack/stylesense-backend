import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

let db;
let useFallback = false;

// Local fallback database in memory
const inMemoryDb = {
  skin_profiles: new Map(), // user_id -> profile
};

if (!process.env.DATABASE_URL) {
  console.warn("⚠️ No DATABASE_URL found in env. Falling back to in-memory storage.");
  useFallback = true;
} else {
  try {
    const { Pool } = pg;
    db = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });

    // Test connection
    await db.query('SELECT NOW()');
    console.log("✅ Connected to PostgreSQL database successfully.");

    // Create table if not exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS skin_profiles (
        user_id VARCHAR(255) PRIMARY KEY,
        skin_tone VARCHAR(50),
        skin_type VARCHAR(50),
        concerns TEXT[],
        recommended_colors TEXT[],
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log("✅ Verified skin_profiles table exists.");
  } catch (error) {
    console.error("❌ Failed to connect to PostgreSQL database:", error.message);
    console.warn("⚠️ Falling back to in-memory storage for development.");
    useFallback = true;
  }
}

// Database wrapper to standardise query calls and support the in-memory fallback
const dbWrapper = {
  query: async (text, params) => {
    if (useFallback) {
      console.log(`[Mock DB Query] Executing query: ${text.replace(/\s+/g, ' ')}`);
      // Parse insert query logic for skin_profiles
      if (text.includes('INSERT INTO skin_profiles')) {
        const [userId, skinTone, skinType, concerns, recommendedColors] = params;
        const profile = {
          user_id: userId,
          skin_tone: skinTone,
          skin_type: skinType,
          concerns: concerns,
          recommended_colors: recommendedColors,
          created_at: new Date()
        };
        inMemoryDb.skin_profiles.set(userId, profile);
        return { rowCount: 1, rows: [profile] };
      }
      
      // Parse select query logic
      if (text.includes('SELECT') && text.includes('skin_profiles') && text.includes('user_id =')) {
        const userId = params[0];
        const profile = inMemoryDb.skin_profiles.get(userId);
        return { rows: profile ? [profile] : [], rowCount: profile ? 1 : 0 };
      }

      return { rows: [], rowCount: 0 };
    }

    return db.query(text, params);
  },
  isFallback: () => useFallback
};

export default dbWrapper;
