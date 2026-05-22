import { initializeApp } from 'firebase/app'
import { getFirestore } from 'firebase/firestore'
import { getFunctions } from 'firebase/functions'

// Replace these placeholders with your own Firebase project config
// Firebase Console → Project Settings → Your Apps → Web App → SDK setup and configuration
const firebaseConfig = {
  apiKey: "AIzaSyA4HFCIp1VJ66ygLbDW7pxYo4dZjc9zI1Q",
  authDomain: "wcpl-2026.firebaseapp.com",
  projectId: "wcpl-2026",
  storageBucket: "wcpl-2026.firebasestorage.app",
  messagingSenderId: "767359419906",
  appId: "1:767359419906:web:fb10cc22aad5d416c9c91b",
}

const app = initializeApp(firebaseConfig)
export const db        = getFirestore(app)
export const functions = getFunctions(app)
