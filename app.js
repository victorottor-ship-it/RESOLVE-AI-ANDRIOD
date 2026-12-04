import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile, sendPasswordResetEmail, signOut, setPersistence, browserLocalPersistence, indexedDBLocalPersistence } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getFirestore, collection, addDoc, getDocs, query, orderBy, limit, serverTimestamp, doc, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

// Firebase web-app config belongs here. It is not the Gemini API key.
const firebaseConfig = {
  apiKey: "AIzaSyAKnnKaqdf0FkXC-toz58jtJMh5ijLq8-k",
  authDomain: "resolve-ai-3c57e.firebaseapp.com",
  projectId: "resolve-ai-3c57e",
  storageBucket: "resolve-ai-3c57e.firebasestorage.app",
  messagingSenderId: "904898771989",
  appId: "1:904898771989:web:16c0afc3b3645b69b7221c"
};

const $ = id => document.getElementById(id);

/* Picture attachments: shrink locally before upload for mobile connections. */
let selectedImageData = "";
let selectedImageName = "";
let selectedFiles = [];
const fileInput = $("fileInput");
const chooseFilesButton = $("chooseFiles");
const attachMenu = $("attachMenu");
$("attachImage")?.addEventListener("click", () => attachMenu?.classList.toggle("hidden"));
$("chooseImage")?.addEventListener("click", () => { attachMenu?.classList.add("hidden"); imageInput?.click(); });
chooseFilesButton?.addEventListener("click", () => { attachMenu?.classList.add("hidden"); fileInput?.click(); });
$("clearFiles")?.addEventListener("click", clearSelectedFiles);

function clearSelectedFiles() {
  selectedFiles = [];
  if (fileInput) fileInput.value = "";
  $("filePreview")?.classList.add("hidden");
  $("filePreviewList")?.replaceChildren();
}
async function readPickedFile(file) {
  const name = file.name || "Selected file";
  const ext = name.split(".").pop().toLowerCase();
  if (ext === "pdf" || file.type === "application/pdf") {
    // PDF.js extracts selectable document text locally; the file itself is not uploaded or stored.
    const pdfjs = await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str || "").join(" "));
    }
    return pages.join("\n");
  }
  const allowedText = /\.(txt|md|csv|json|xml|html|htm|js|ts|jsx|tsx|css|py|java|c|cpp|h|sql|log|yaml|yml|ini|sh|env|rtf)$/i;
  if (file.type.startsWith("text/") || allowedText.test(name) || file.type === "application/json") {
    return await file.text();
  }
  throw new Error("This file type is not supported yet. Choose a PDF or a text-based file (TXT, CSV, MD, JSON, code, and similar).");
}
fileInput?.addEventListener("change", async () => {
  const picked = Array.from(fileInput.files || []);
  if (!picked.length) return;
  showMessage("appMessage", "Reading selected file(s) on your device…");
  try {
    const additions = [];
    for (const file of picked) {
      const text = await readPickedFile(file);
      additions.push({ name: file.name, text });
    }
    selectedFiles = [...selectedFiles, ...additions];
    renderFilePreview();
    showMessage("appMessage", "File(s) attached. Their text will be included with your question.");
  } catch (error) {
    showMessage("appMessage", error.message || "Could not read the selected file.", true);
  } finally {
    fileInput.value = "";
  }
});
function renderFilePreview() {
  const preview = $("filePreview");
  const list = $("filePreviewList");
  if (!preview || !list) return;
  list.replaceChildren();
  selectedFiles.forEach((file, index) => {
    const item = document.createElement("div");
    item.className = "file-chip";
    const label = document.createElement("span");
    label.textContent = file.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-image";
    remove.setAttribute("aria-label", "Remove " + file.name);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      selectedFiles.splice(index, 1);
      renderFilePreview();
    });
    item.append(label, remove);
    list.append(item);
  });
  preview.classList.toggle("hidden", !selectedFiles.length);
}
function getFileContext() {
  return selectedFiles.map(file => "\n\n--- ATTACHED FILE: " + file.name + " ---\n" + file.text + "\n--- END FILE ---").join("");
}
const imageInput = $("imageInput");

/* Voice input: speech is converted to editable text before the user sends it. */
let voiceRecognition = null;
let voiceListening = false;
const voiceInputButton = $("voiceInputButton");
function setVoiceListening(active) {
  voiceListening = active;
  if (!voiceInputButton) return;
  voiceInputButton.classList.toggle("is-listening", active);
  voiceInputButton.setAttribute("aria-pressed", String(active));
  voiceInputButton.innerHTML = active ? "⏹ <span>Listening…</span>" : "🎙️ <span>Voice</span>";
  voiceInputButton.setAttribute("aria-label", active ? "Stop voice input" : "Speak your message");
}
voiceInputButton?.addEventListener("click", () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showMessage("appMessage", "Voice input is not supported on this device or browser. You can still type your message.", true);
    return;
  }
  if (voiceListening && voiceRecognition) {
    voiceRecognition.stop();
    return;
  }
  try {
    voiceRecognition = new SpeechRecognition();
    voiceRecognition.lang = navigator.language || "en-NG";
    voiceRecognition.continuous = false;
    voiceRecognition.interimResults = true;
    voiceRecognition.onstart = () => {
      setVoiceListening(true);
      showMessage("appMessage", "Listening… speak your message now.");
    };
    voiceRecognition.onresult = event => {
      const transcript = Array.from(event.results).map(result => result[0]?.transcript || "").join(" ").trim();
      if (transcript) {
        const field = $("problem");
        field.value = transcript;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    voiceRecognition.onerror = event => {
      const message = event.error === "not-allowed"
        ? "Microphone permission was denied. Allow microphone access in your device settings."
        : event.error === "no-speech" ? "No speech was detected. Tap Voice and try again." : "Voice input stopped. You can type your message instead.";
      showMessage("appMessage", message, true);
      setVoiceListening(false);
    };
    voiceRecognition.onend = () => setVoiceListening(false);
    voiceRecognition.start();
  } catch (error) {
    setVoiceListening(false);
    showMessage("appMessage", "Could not start the microphone. Check microphone permission and try again.", true);
  }
});

/* Read-aloud controls use the device's built-in text-to-speech voice. */
function speakAssistantMessage(text, button) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    showMessage("appMessage", "Read aloud is not supported on this device.", true);
    return;
  }
  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    document.querySelectorAll(".read-aloud-button").forEach(item => {
      item.textContent = "🔊 Read aloud";
      item.setAttribute("aria-pressed", "false");
    });
    if (button.dataset.speaking === "true") return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = navigator.language || "en";
  utterance.rate = 0.95;
  utterance.onstart = () => {
    button.dataset.speaking = "true";
    button.textContent = "⏹ Stop reading";
    button.setAttribute("aria-pressed", "true");
  };
  const reset = () => {
    button.dataset.speaking = "false";
    button.textContent = "🔊 Read aloud";
    button.setAttribute("aria-pressed", "false");
  };
  utterance.onend = reset;
  utterance.onerror = reset;
  window.speechSynthesis.speak(utterance);
}
window.addEventListener("pagehide", () => {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (voiceRecognition && voiceListening) voiceRecognition.stop();
});

// Picture selection is opened from the plus-button attachment menu.
$("removeImage")?.addEventListener("click", clearSelectedImage);
function clearSelectedImage() {
  selectedImageData = ""; selectedImageName = "";
  if (imageInput) imageInput.value = "";
  $("imagePreview")?.classList.add("hidden");
  if ($("imagePreviewPhoto")) $("imagePreviewPhoto").removeAttribute("src");
}
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) return reject(new Error("Choose an image file."));
    if (file.size > 12 * 1024 * 1024) return reject(new Error("Choose a picture smaller than 12 MB."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this picture."));
    reader.onload = () => {
      const picture = new Image();
      picture.onerror = () => reject(new Error("This image format is not supported. Try JPG or PNG."));
      picture.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(picture.naturalWidth, picture.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
        canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      picture.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
imageInput?.addEventListener("change", async () => {
  const file = imageInput.files?.[0];
  if (!file) return;
  showMessage("appMessage", "Preparing your picture…");
  try {
    selectedImageData = await compressImageFile(file);
    selectedImageName = file.name.slice(0, 120);
    $("imagePreviewPhoto").src = selectedImageData;
    $("imagePreviewName").textContent = selectedImageName || "Picture attached";
    $("imagePreview").classList.remove("hidden");
    showMessage("appMessage", "Picture attached. Add a question or send it for analysis.");
  } catch (error) {
    clearSelectedImage();
    showMessage("appMessage", error.message || "Could not attach that picture.", true);
  }
});

function updateImageModeUI() {
  const mode = $("imageMode")?.value || "analyze";
  const buttonText = mode === "analyze" ? (currentCaseId ? "Send follow-up" : "Send") : mode === "edit" ? "Redesign picture" : "Create picture";
  $("analyse").querySelector("span").textContent = buttonText;
  $("problem").placeholder = mode === "analyze"
    ? "Ask a question, describe a problem, or explain what you want to understand from the picture."
    : mode === "edit"
      ? "Describe the changes you want: style, background, colours, composition, or improvements."
      : "Describe the picture you want RESOLVE AI to create.";
  $("imageModeHint") && ($("imageModeHint").textContent = mode === "analyze"
    ? "Attach a picture to identify it, read it, or ask questions about it."
    : mode === "edit"
      ? "Attach a picture, then describe how you want RESOLVE AI to edit or redesign it."
      : "Describe a new picture. You may attach a reference image to guide the result.");
}
$("imageMode")?.addEventListener("change", updateImageModeUI);

const nativeApp = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === "android");
document.body.classList.add("chat-ui");
if (nativeApp) {
  document.body.classList.add("native-app");
  const bootSplash = document.getElementById("bootSplash");
  if (bootSplash) window.setTimeout(() => bootSplash.classList.add("boot-splash-out"), 5000);
}
const apiUrl = "https://resolve-ai-andriod.victorottor.workers.dev/api/investigate";
const imageApiUrl = apiUrl.replace("/api/investigate", "/api/image");

async function resizeImageData(dataUrl, maxSide = 512) {
  return new Promise((resolve, reject) => {
    const picture = new Image();
    picture.onerror = () => reject(new Error("Could not prepare the image for editing."));
    picture.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(picture.naturalWidth, picture.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
      canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    picture.src = dataUrl;
  });
}

const authView = $("authView");
const appView = $("appView");
let auth;
let db;
let authReady = Promise.resolve();
let signup = false;
let currentReport = "";
let currentCaseId = null;
let currentMessages = [];

/* Ask for microphone permission on app entry; browser permission must be requested by a user tap. */
const microphoneDialog = $("microphonePermissionDialog");
const microphoneStatus = $("microphonePermissionStatus");
const allowMicrophoneButton = $("allowMicrophoneButton");
const showMicrophonePermissionPrompt = async () => {
  if (!microphoneDialog || !navigator.mediaDevices?.getUserMedia) return;
  try {
    if (navigator.permissions?.query) {
      const permission = await navigator.permissions.query({ name: "microphone" });
      if (permission.state === "granted") {
        microphoneDialog.classList.add("hidden");
        return;
      }
    }
  } catch (_) {
    // Some Android WebViews do not implement microphone permission queries.
  }
  microphoneDialog.classList.remove("hidden");
};
allowMicrophoneButton?.addEventListener("click", async () => {
  if (!navigator.mediaDevices?.getUserMedia) {
    if (microphoneStatus) microphoneStatus.textContent = "Microphone access is unavailable in this app environment. Update the app or use a supported browser.";
    return;
  }
  allowMicrophoneButton.disabled = true;
  if (microphoneStatus) microphoneStatus.textContent = "Waiting for microphone permission…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    microphoneDialog?.classList.add("hidden");
    showMessage("appMessage", "Microphone access is enabled. Tap Voice to speak your message.");
  } catch (error) {
    const denied = error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError";
    if (microphoneStatus) microphoneStatus.textContent = denied
      ? "Permission was not granted. Open your device app settings, allow Microphone for RESOLVE AI, then reopen the app."
      : "The microphone could not be opened. Check your device settings and try again.";
  } finally {
    allowMicrophoneButton.disabled = false;
  }
});
$("notNowMicrophoneButton")?.addEventListener("click", () => microphoneDialog?.classList.add("hidden"));

function showMessage(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.style.color = error ? "#ffaaa9" : "#80e0bf";
}

function configReady() {
  return typeof firebaseConfig.apiKey === "string" &&
    firebaseConfig.apiKey.startsWith("AIza") &&
    typeof firebaseConfig.projectId === "string" &&
    !firebaseConfig.projectId.startsWith("YOUR_") &&
    typeof firebaseConfig.appId === "string" &&
    !firebaseConfig.appId.startsWith("YOUR_");
}

if (!configReady()) {
  showMessage("authMessage", "Setup required: add your Firebase web-app config in public/app.js, then deploy the project. See SETUP.md.", true);
} else {
  try {
    const firebaseApp = initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    db = getFirestore(firebaseApp);

    // Hide sign-in while Firebase restores the saved session.
    // Firebase persists its refresh-token session; the app never stores passwords.
    authView.classList.add("hidden");
    appView.classList.add("hidden");
    const persistSession = async () => {
      try {
        await setPersistence(auth, nativeApp ? indexedDBLocalPersistence : browserLocalPersistence);
      } catch (persistenceError) {
        // Some Android WebViews have IndexedDB quirks; durable local storage is fallback.
        if (!nativeApp) throw persistenceError;
        await setPersistence(auth, browserLocalPersistence);
      }
    };
    authReady = persistSession()
      .then(() => {
        onAuthStateChanged(
          auth,
          user => {
            authView.classList.toggle("hidden", Boolean(user));
            appView.classList.toggle("hidden", !user);
            if (user) {
              refreshProfile(user);
              renderConversationThread();
              showMicrophonePermissionPrompt();
              loadHistory().catch(error => showMessage("appMessage", friendlyError(error), true));
            } else {
              currentCaseId = null; currentMessages = [];
              refreshProfile(null);
            }
          },
          error => showMessage("authMessage", friendlyError(error), true)
        );
      })
      .catch(error => {
        showMessage("authMessage", "Could not keep your login on this device. Check storage permissions and reopen the app. " + friendlyError(error), true);
        throw error;
      });
  } catch (error) {
    showMessage("authMessage", friendlyError(error), true);
  }
}

if (nativeApp) {
  document.body.classList.add("native-app");
  document.querySelectorAll(".native-only").forEach(el => el.classList.remove("hidden"));
  document.querySelectorAll(".web-history-only").forEach(el => el.classList.add("hidden"));
}

function closeHistoryDrawer() {
  $("historyDrawer")?.classList.remove("open");
  $("historyBackdrop")?.classList.remove("open");
  $("historyToggle")?.setAttribute("aria-expanded", "false");
}

$("historyToggle")?.addEventListener("click", () => {
  const open = $("historyDrawer").classList.toggle("open");
  $("historyBackdrop").classList.toggle("open", open);
  $("historyToggle").setAttribute("aria-expanded", String(open));
});
$("historyClose")?.addEventListener("click", closeHistoryDrawer);
$("historyBackdrop")?.addEventListener("click", closeHistoryDrawer);
$("historySearch")?.addEventListener("input", () => loadHistory().catch(error => showMessage("appMessage", friendlyError(error), true)));
function startNewChat() {
  currentCaseId = null;
  currentMessages = [];
  currentReport = "";
  $("problem").value = "";
  $("problem").style.height = "";
  $("result").classList.add("hidden");
  renderConversationThread();
  if ($("workspaceTitle")) $("workspaceTitle").textContent = "What would you like to work on?";
  if ($("workspaceSubtitle")) $("workspaceSubtitle").textContent = "Ask anything. RESOLVE AI is ready to help.";
  $("analyse").querySelector("span").textContent = "Send";
  $("charCount").textContent = "0";
  closeHistoryDrawer();
  $("problem").focus();
}
$("newConversation")?.addEventListener("click", startNewChat);
$("drawerNewChat")?.addEventListener("click", startNewChat);

$("loginTab").addEventListener("click", () => setMode(false));
$("signupTab").addEventListener("click", () => setMode(true));

function setMode(createAccount) {
  signup = createAccount;
  $("loginTab").classList.toggle("active", !signup);
  $("signupTab").classList.toggle("active", signup);
  $("loginTab").setAttribute("aria-selected", String(!signup));
  $("signupTab").setAttribute("aria-selected", String(signup));
  $("nameField").classList.toggle("hidden", !signup);
  $("name").required = signup;
  $("password").autocomplete = signup ? "new-password" : "current-password";
  $("authSubmit").querySelector("span").textContent = signup ? "Create account" : "Sign in";
  showMessage("authMessage", "");
}

$("authForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!auth) {
    showMessage("authMessage", "Firebase is not configured yet. Complete the setup instructions first.", true);
    return;
  }
  try {
    await authReady;
  } catch {
    return;
  }
  const email = $("email").value.trim();
  const password = $("password").value;
  const submit = $("authSubmit");
  submit.disabled = true;
  showMessage("authMessage", signup ? "Creating your account…" : "Signing in…");
  try {
    if (signup) {
      const name = $("name").value.trim();
      if (!name) throw new Error("Enter your name.");
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: name });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    showMessage("authMessage", friendlyError(error), true);
  } finally {
    submit.disabled = false;
  }
});

function friendlyError(error) {
  const messages = {
    "auth/configuration-not-found": "Firebase Authentication is not enabled for this project. In Firebase Console, open Authentication, click Get started, and enable Email/Password. Confirm the web-app config belongs to the same Firebase project.",
    "auth/email-already-in-use": "That email already has an account. Sign in instead.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/weak-password": "Use a password with at least 8 characters.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/too-many-requests": "Too many attempts. Wait a little and try again.",
    "auth/network-request-failed": "Network problem. Check your connection."
  };
  return messages[error.code] || error.message || "Something went wrong. Please try again.";
}

$("logout").addEventListener("click", async () => {
  if (auth) await signOut(auth);
});

// Native account profile: Firebase Auth stores the display name and photo URL.
function refreshProfile(user) {
  if (!$("profileToggle")) return;
  const name = user?.displayName || "User profile";
  const photo = user?.photoURL || "";
  $("profileTriggerName").textContent = name;
  $("profileDisplayName").textContent = name;
  $("profileEmail").textContent = user?.email || "Not signed in";
  $("profileNameInput").value = user?.displayName || "";
  $("profilePhotoInput").value = photo;
  for (const id of ["profileAvatar", "profileLargeAvatar"]) {
    const avatar = $(id);
    avatar.replaceChildren();
    if (photo) {
      const image = document.createElement("img");
      image.src = photo;
      image.alt = "Profile picture";
      image.referrerPolicy = "no-referrer";
      image.onerror = () => { avatar.textContent = (name.trim()[0] || "U").toUpperCase(); };
      avatar.append(image);
    } else avatar.textContent = (name.trim()[0] || "U").toUpperCase();
  }
}
function closeProfileMenu() {
  $("profileMenu")?.classList.add("hidden");
  $("profileToggle")?.setAttribute("aria-expanded", "false");
}
$("profileToggle")?.addEventListener("click", () => {
  const open = $("profileMenu").classList.toggle("hidden") === false;
  $("profileToggle").setAttribute("aria-expanded", String(open));
});
$("profileClose")?.addEventListener("click", closeProfileMenu);
$("profileForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const user = auth?.currentUser;
  if (!user) return;
  const displayName = $("profileNameInput").value.trim();
  const photoURL = $("profilePhotoInput").value.trim();
  if (!displayName) { showMessage("profileMessage", "Enter a display name.", true); return; }
  if (photoURL && !/^https:\/\//i.test(photoURL)) { showMessage("profileMessage", "Use a secure HTTPS image link.", true); return; }
  const save = $("profileForm").querySelector('button[type="submit"]');
  save.disabled = true;
  try {
    await updateProfile(user, { displayName, photoURL: photoURL || null });
    refreshProfile(user);
    showMessage("profileMessage", "Profile updated successfully.");
  } catch (error) { showMessage("profileMessage", friendlyError(error), true); }
  finally { save.disabled = false; }
});
$("resetPassword")?.addEventListener("click", async () => {
  const email = auth?.currentUser?.email;
  if (!email) return showMessage("profileMessage", "No account email is available.", true);
  try {
    await sendPasswordResetEmail(auth, email);
    showMessage("profileMessage", `Password-reset instructions sent to ${email}.`);
  } catch (error) { showMessage("profileMessage", friendlyError(error), true); }
});
$("profileSignOut")?.addEventListener("click", async () => { closeProfileMenu(); if (auth) await signOut(auth); });

$("analyse").addEventListener("click", async () => {
  if (!auth?.currentUser || !db) {
    showMessage("appMessage", "Sign in after Firebase has been configured.", true);
    return;
  }
  const problemField = $("problem");
  const imageMode = $("imageMode")?.value || "analyze";
  let problem = problemField.value.trim();
  const attachedFileContext = getFileContext();
  const submittedFileNames = selectedFiles.map(file => file.name);
  if (attachedFileContext) problem += attachedFileContext;
  const submittedImage = selectedImageData;
  const submittedImageName = selectedImageName;
  if (!problem && submittedImage && imageMode === "analyze") problem = "Please inspect the attached picture and explain what you can determine.";
  if (!problem && imageMode === "edit" && submittedImage) problem = "Redesign this picture in a polished, high-quality style while preserving its main subject.";
  if ((!problem && !submittedImage && !attachedFileContext) || (imageMode === "edit" && !submittedImage) || (imageMode === "create" && !problem.trim())) {
    showMessage("appMessage", imageMode === "edit" ? "Attach a picture to edit, then describe the changes." : imageMode === "create" ? "Describe the picture you want to create." : "Enter your request or attach a picture.", true);
    return;
  }
  const button = $("analyse");
  const submittedText = problemField.value;
  // Clear the composer as soon as the message is submitted, not after the AI
  // response or Firestore history save. Keep the captured text for the request.
  problemField.value = "";
  problemField.style.height = "";
  if ($("charCount")) $("charCount").textContent = "0";
  button.disabled = true;
  button.querySelector("span").textContent = imageMode === "analyze" ? "Thinking…" : imageMode === "edit" ? "Editing…" : "Creating…";
  showMessage("appMessage", imageMode === "analyze" ? "RESOLVE AI is thinking…" : "RESOLVE AI is preparing your image…");
  try {
    const priorContext = currentCaseId && currentMessages.length
      ? currentMessages.slice(-12).map(m => `${m.role === "assistant" ? "RESOLVE AI" : "USER"}: ${m.content}`).join("\n\n")
      : "";
    const contextualProblem = priorContext
      ? `Continue this investigation using the conversation context below. Treat earlier AI output as suggestions, not verified facts.\n\n${priorContext}\n\nUSER FOLLOW-UP: ${problem}`
      : problem;
    const token = await auth.currentUser.getIdToken();
    let response;
    try {
      const imageForRequest = submittedImage ? await resizeImageData(submittedImage, 512) : "";
      response = await fetch(imageMode === "analyze" ? apiUrl : imageApiUrl, {
        method: "POST",
        mode: "cors",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify(imageMode === "analyze"
          ? { problem: contextualProblem, category: $("category").value, priority: $("priority").value, image: submittedImage || undefined }
          : { prompt: problem, mode: imageMode, image: imageForRequest || undefined })
      });
    } catch (networkError) {
      console.error("RESOLVE AI Worker network request failed:", networkError);
      throw new Error("Cannot connect to RESOLVE AI's AI server. Check your internet connection. If your internet is working, the Worker endpoint or its deployment is unreachable.");
    }
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : { error: (await response.text()).slice(0, 240) };
    if (!response.ok) throw new Error(data.error || `The AI service returned an error (${response.status}).`);
    currentReport = renderReport(data);
    $("result").classList.remove("hidden");
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });

    // Ready as soon as the AI answer arrives; history saving must not block
    // the composer when Firestore is slow or temporarily offline.
    button.disabled = false;
    button.querySelector("span").textContent = "Send";
    showMessage("appMessage", imageMode === "analyze" ? "Answer complete. RESOLVE AI is ready for your next question." : "Picture ready. RESOLVE AI is ready for another image request.");

    const historyData = data.image ? { ...data, image: "[Generated image shown in this session; image file is not stored in chat history]" } : data;
    const assistantText = JSON.stringify(historyData);
    const newMessages = [
      ...currentMessages,
      { role: "user", content: problem + (submittedImage ? `\n\n📷 Picture attached: ${submittedImageName || "image"}` : "") + (submittedFileNames.length ? `\n\n📎 Files attached: ${submittedFileNames.join(", ")}` : ""), createdAt: new Date().toISOString() },
      { role: "assistant", content: assistantText, createdAt: new Date().toISOString() }
    ].slice(-40);
    const caseCollection = collection(db, "users", auth.currentUser.uid, "cases");
    if (currentCaseId) {
      await updateDoc(doc(db, "users", auth.currentUser.uid, "cases", currentCaseId), {
        messages: newMessages,
        result: historyData,
        problem: newMessages.find(m => m.role === "user")?.content || problem,
        title: data.title || problem.slice(0, 64),
        updatedAt: serverTimestamp()
      });
    } else {
      const saved = await addDoc(caseCollection, {
        problem,
        title: data.title || problem.slice(0, 64),
        category: $("category").value,
        priority: $("priority").value,
        result: historyData,
        messages: newMessages,
        pinned: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      currentCaseId = saved.id;
    }
    currentMessages = newMessages;
    if (submittedImage && selectedImageData === submittedImage) clearSelectedImage();
    if (submittedFileNames.length) clearSelectedFiles();
    if (problemField.value.trim() === problem) {
      problemField.value = "";
      if ($("charCount")) $("charCount").textContent = "0";
    }
    renderConversationThread();
    if (nativeApp) {
      if ($("workspaceTitle")) $("workspaceTitle").textContent = data.title || "Investigation";
      if ($("workspaceSubtitle")) $("workspaceSubtitle").textContent = "Continue this conversation below. Your history is saved to your account.";
    }
    $("analyse").querySelector("span").textContent = "Send";
    // The answer is complete: return the composer to Ready without waiting for
    // the history drawer to refresh. History refresh is non-blocking.
    button.disabled = false;
    showMessage("appMessage", imageMode === "analyze" ? "Answer complete. RESOLVE AI is ready for your next question." : "Picture ready. RESOLVE AI is ready for another image request.");
    loadHistory().catch(error => console.warn("History refresh after answer:", error));
  } catch (error) {
    // If sending failed, restore the submitted text unless the user has
    // already started typing a new message.
    if (!problemField.value.trim() && submittedText.trim()) {
      problemField.value = submittedText;
      problemField.dispatchEvent(new Event("input", { bubbles: true }));
    }
    showMessage("appMessage", friendlyError(error), true);
  } finally {
    button.disabled = false;
    button.querySelector("span").textContent = currentCaseId ? "Send follow-up" : "Send";
  }
});

function renderReport(data) {
  const root = $("resultBody");
  root.replaceChildren();
  if (typeof data.image === "string" && data.image.startsWith("data:image/")) {
    const figure = document.createElement("figure");
    figure.className = "generated-image-figure";
    const image = document.createElement("img");
    image.className = "generated-image";
    image.src = data.image;
    image.alt = data.mode === "edit" ? "RESOLVE AI redesigned picture" : "Picture created by RESOLVE AI";
    const caption = document.createElement("figcaption");
    caption.textContent = data.mode === "edit" ? "Your redesigned picture" : "Your generated picture";
    const download = document.createElement("button");
    download.type = "button";
    download.className = "button secondary image-download";
    download.textContent = "Save picture";
    download.addEventListener("click", () => {
      const link = document.createElement("a");
      link.href = data.image;
      link.download = "resolve-ai-picture.png";
      link.click();
    });
    figure.append(image, caption, download);
    root.append(figure);
  }
  // The Worker returns the analysis in { result: "..." }.
  // Also accept a structured response if the API evolves later.
  const plainAnswer = typeof data.result === "string" ? data.result.trim() : "";
  const sections = plainAnswer && !data.framing && !data.approach && !data.actions
    ? [["AI response", plainAnswer]]
    : [
        ["Problem framing", data.framing],
        ["Possible root causes", data.causes],
        ["Recommended approach", data.approach],
        ["Action plan", data.actions],
        ["Progress measures", data.measure]
      ];
  for (const [title, value] of sections) {
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) continue;
    const block = document.createElement("section");
    block.className = "result-block";
    const heading = document.createElement("h3");
    heading.textContent = title;
    block.append(heading);
    if (Array.isArray(value)) {
      const list = document.createElement(title === "Action plan" ? "ol" : "ul");
      value.forEach(item => {
        const li = document.createElement("li");
        li.textContent = String(item);
        list.append(li);
      });
      block.append(list);
    } else {
      const paragraph = document.createElement("p");
      paragraph.textContent = String(value);
      paragraph.style.whiteSpace = "pre-wrap";
      block.append(paragraph);
    }
    root.append(block);
  }
  $("resultTitle").textContent = data.title || "RESOLVE AI response";
  return sections.map(([title, value]) => `${title}: ${Array.isArray(value) ? value.join("; ") : value || ""}`).join("\n\n");
}

$("copy").addEventListener("click", async () => {
  if (!currentReport) return;
  try {
    await navigator.clipboard.writeText(currentReport);
    $("copy").textContent = "Copied ✓";
    setTimeout(() => { $("copy").textContent = "Copy report"; }, 1800);
  } catch {
    showMessage("appMessage", "Copy is unavailable in this browser. You can select and copy the report text.", true);
  }
});

async function loadHistory() {
  if (!auth?.currentUser || !db) return;
  const historyQuery = query(
    collection(db, "users", auth.currentUser.uid, "cases"),
    orderBy("createdAt", "desc"),
    limit(nativeApp ? 100 : 10)
  );
  const snapshot = await getDocs(historyQuery);
  const records = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  const timestamp = value => value?.toDate?.().getTime?.() || (value ? new Date(value).getTime() : 0);
  records.sort((a, b) => timestamp(b.updatedAt || b.createdAt) - timestamp(a.updatedAt || a.createdAt));
  const host = $("historyList");
  if (host) {
    host.replaceChildren();
    if (!records.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No investigations saved yet. Your first report will appear here.";
      host.append(empty);
    } else {
      records.forEach(value => {
        const row = document.createElement("div");
        row.className = "history-item";
        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.textContent = (value.title || value.problem || "Untitled problem").slice(0, 95);
        openButton.addEventListener("click", () => openConversation(value));
        const date = document.createElement("small");
        date.textContent = value.createdAt?.toDate?.().toLocaleString() || "Recently saved";
        row.append(openButton, date);
        host.append(row);
      });
    }
  }

  const conversationHost = $("conversationList");
  if (!conversationHost || !nativeApp) return;
  const search = ($("historySearch")?.value || "").trim().toLowerCase();
  const filtered = records.filter(value => `${value.title || ""} ${value.problem || ""}`.toLowerCase().includes(search));
  filtered.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  conversationHost.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = search ? "No matching conversations." : "Your conversations will appear here.";
    conversationHost.append(empty);
    return;
  }
  filtered.forEach(value => {
    const row = document.createElement("div");
    row.className = "conversation-row";
    const open = document.createElement("button");
    open.className = "conversation-open";
    open.type = "button";
    open.textContent = `${value.pinned ? "📌 " : ""}${value.title || value.problem || "Untitled conversation"}`;
    open.addEventListener("click", () => openConversation(value));
    const tools = document.createElement("div");
    tools.className = "conversation-tools";
    const pin = document.createElement("button");
    pin.type = "button"; pin.textContent = value.pinned ? "Unpin" : "Pin";
    pin.addEventListener("click", async () => {
      await updateDoc(doc(db, "users", auth.currentUser.uid, "cases", value.id), { pinned: !value.pinned });
      await loadHistory();
    });
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "Delete";
    remove.addEventListener("click", async () => {
      if (!confirm("Delete this conversation permanently?")) return;
      await deleteDoc(doc(db, "users", auth.currentUser.uid, "cases", value.id));
      if (currentCaseId === value.id) $("newConversation").click();
      await loadHistory();
    });
    tools.append(pin, remove); row.append(open, tools); conversationHost.append(row);
  });
}

function renderConversationThread() {
  const host = $("conversationThread");
  if (!host) return;
  host.replaceChildren();

  if (!currentMessages.length) {
    const welcome = document.createElement("div");
    welcome.className = "chat-welcome";
    const mark = document.createElement("div");
    mark.className = "chat-welcome-mark";
    mark.textContent = "R.";
    const title = document.createElement("h1");
    title.textContent = "What can I help you with?";
    const subtitle = document.createElement("p");
    subtitle.textContent = "Ask a question, explore an idea, solve a problem, or attach a file.";
    welcome.append(mark, title, subtitle);
    host.append(welcome);
    host.classList.remove("hidden");
    return;
  }

  currentMessages.forEach(message => {
    const bubble = document.createElement("article");
    bubble.className = `chat-message ${message.role === "assistant" ? "assistant-message" : "user-message"}`;
    if (message.role === "assistant") {
      const mark = document.createElement("span");
      mark.className = "assistant-mark";
      mark.textContent = "R.";
      bubble.append(mark);
    }
    const body = document.createElement("div");
    body.className = "chat-message-body";
    let content = message.content || "";
    if (message.role === "assistant") {
      try {
        const parsed = JSON.parse(content);
        if (typeof parsed.result === "string") content = parsed.result;
        else content = [
          parsed.title,
          parsed.framing && `Problem framing\\n${parsed.framing}`,
          parsed.causes && `Possible causes\\n${Array.isArray(parsed.causes) ? parsed.causes.join("\\n") : parsed.causes}`,
          parsed.approach && `Recommended approach\\n${parsed.approach}`,
          Array.isArray(parsed.actions) && parsed.actions.length ? `Action plan\\n${parsed.actions.map((item, i) => `${i + 1}. ${item}`).join("\\n")}` : "",
          parsed.measure && `Progress measures\\n${Array.isArray(parsed.measure) ? parsed.measure.join("\\n") : parsed.measure}`
        ].filter(Boolean).join("\\n\\n");
      } catch { /* Keep plain-text assistant content. */ }
    }
    const paragraph = document.createElement("p");
    paragraph.textContent = content;
    body.append(paragraph);
    bubble.append(body);
    if (message.role === "assistant" && content.trim()) {
      const readButton = document.createElement("button");
      readButton.type = "button";
      readButton.className = "read-aloud-button";
      readButton.textContent = "🔊 Read aloud";
      readButton.setAttribute("aria-label", "Read this RESOLVE AI response aloud");
      readButton.setAttribute("aria-pressed", "false");
      readButton.dataset.speaking = "false";
      readButton.addEventListener("click", () => speakAssistantMessage(content, readButton));
      bubble.append(readButton);
    }
    host.append(bubble);
  });
  host.classList.remove("hidden");
  requestAnimationFrame(() => host.scrollTo({ top: host.scrollHeight, behavior: "smooth" }));
}

function openConversation(value) {
  currentCaseId = value.id;
  currentMessages = Array.isArray(value.messages) && value.messages.length
    ? value.messages
    : [
        { role: "user", content: value.problem || "" },
        { role: "assistant", content: JSON.stringify(value.result || {}) }
      ];
  currentReport = renderReport(value.result || {});
  renderConversationThread();
  $("result").classList.remove("hidden");
  if ($("workspaceTitle")) $("workspaceTitle").textContent = value.title || value.problem || "Saved investigation";
  if ($("workspaceSubtitle")) $("workspaceSubtitle").textContent = "Conversation restored. Add a follow-up to continue this investigation.";
  $("analyse").querySelector("span").textContent = "Send follow-up";
  $("problem").value = "";
  $("charCount").textContent = "0 characters";
  closeHistoryDrawer();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// A local file preview can show the design, but Firebase and the AI endpoint need HTTPS hosting.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(new URL("./sw.js", import.meta.url))
      .catch(error => console.warn("RESOLVE AI service worker registration:", error));
  });
}

updateImageModeUI();
const problemBox = $("problem");
if (problemBox) {
  problemBox.addEventListener("input", () => {
    $("charCount").textContent = problemBox.value.length.toLocaleString();
    problemBox.style.height = "auto";
    problemBox.style.height = Math.min(problemBox.scrollHeight, 180) + "px";
  });
  problemBox.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      $("analyse")?.click();
    }
  });
}
