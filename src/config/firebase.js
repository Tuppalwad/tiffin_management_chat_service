/**
 * Firebase Admin SDK Configuration for Chat Push Notifications
 */

const admin = require('firebase-admin');
const path = require('path');
const fs = require('fs');

let firebaseApp = null;

try {
  const serviceAccountPath = path.join(__dirname, 'firebase-service-account.json');

  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    if (serviceAccount.private_key) {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
    }
    firebaseApp = admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
    console.log('🔥 [Chat] Firebase Admin SDK initialized from env config');
  } else if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = require('./firebase-service-account.json');
    firebaseApp = admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
    console.log('🔥 [Chat] Firebase Admin SDK initialized from service account JSON');
  } else {
    console.warn('⚠️ [Chat] Firebase service account not found. Push notifications disabled.');
  }
} catch (error) {
  console.error('❌ [Chat] Error initializing Firebase Admin:', error.message);
}

module.exports = {
  admin,
  firebaseApp,
};
