// ==============================
// State Management
// ==============================
const APP_STATE = {
    currentUser: null,
    typebotSessionId: null,
    messages: [],
    isLoading: false
};

// ==============================
// Constants
// ==============================
const TYPEBOT_CONFIG = {
    startChatUrl: 'https://bot.rh-documentos.top/api/v1/typebots/legalizador-juanita-2-nbvm0nx/startChat',
    continueChat: (sessionId) => `https://bot.rh-documentos.top/api/v1/sessions/${sessionId}/continueChat`
};

const RETRY_CONFIG = {
    maxAttempts: 3,
    lockoutDuration: 15 * 60 * 1000 // 15 minutes in milliseconds
};

// ==============================
// Utility Functions
// ==============================

// Simple hash function for password (client-side only, NOT secure for production)
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
    }
    return hash.toString(36);
}

// Get current timestamp
function getCurrentTimestamp() {
    return new Date().toLocaleTimeString('es-CO', {
        hour: '2-digit',
        minute: '2-digit'
    });
}

// Show/hide loading overlay
function setLoading(isLoading) {
    APP_STATE.isLoading = isLoading;
    const overlay = document.getElementById('loadingOverlay');
    if (isLoading) {
        overlay.classList.remove('hidden');
    } else {
        overlay.classList.add('hidden');
    }
}

// Switch between screens
function switchScreen(screenId) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    document.getElementById(screenId).classList.add('active');
}

// ==============================
// Local Storage Management
// ==============================

function getUsers() {
    const users = localStorage.getItem('users');
    return users ? JSON.parse(users) : {};
}

function saveUsers(users) {
    localStorage.setItem('users', JSON.stringify(users));
}

function getCurrentUser() {
    const username = localStorage.getItem('currentUser');
    return username;
}

function setCurrentUser(username) {
    localStorage.setItem('currentUser', username);
    APP_STATE.currentUser = username;
}

function clearCurrentUser() {
    localStorage.removeItem('currentUser');
    APP_STATE.currentUser = null;
}

// ==============================
// Retry Blocking System
// ==============================

function getFailedAttempts(username) {
    const users = getUsers();
    if (!users[username] || !users[username].failedAttempts) {
        return { count: 0, lockoutUntil: null };
    }
    return users[username].failedAttempts;
}

function recordFailedAttempt(username) {
    const users = getUsers();
    if (!users[username]) return;

    if (!users[username].failedAttempts) {
        users[username].failedAttempts = { count: 0, lockoutUntil: null };
    }

    users[username].failedAttempts.count++;

    if (users[username].failedAttempts.count >= RETRY_CONFIG.maxAttempts) {
        users[username].failedAttempts.lockoutUntil = Date.now() + RETRY_CONFIG.lockoutDuration;
    }

    saveUsers(users);
    return users[username].failedAttempts;
}

function clearFailedAttempts(username) {
    const users = getUsers();
    if (!users[username]) return;

    users[username].failedAttempts = { count: 0, lockoutUntil: null };
    saveUsers(users);
}

function isAccountLocked(username) {
    const attempts = getFailedAttempts(username);
    if (!attempts.lockoutUntil) return false;

    if (Date.now() < attempts.lockoutUntil) {
        return true;
    } else {
        // Lockout expired, clear it
        clearFailedAttempts(username);
        return false;
    }
}

function getRemainingLockoutTime(username) {
    const attempts = getFailedAttempts(username);
    if (!attempts.lockoutUntil) return 0;

    const remaining = attempts.lockoutUntil - Date.now();
    return remaining > 0 ? remaining : 0;
}

// ==============================
// Authentication
// ==============================

function registerUser(username, password) {
    const users = getUsers();

    if (users[username]) {
        return { success: false, error: 'El usuario ya existe' };
    }

    if (username.length < 3) {
        return { success: false, error: 'El usuario debe tener al menos 3 caracteres' };
    }

    if (password.length < 3) {
        return { success: false, error: 'La contraseña debe tener al menos 3 caracteres' };
    }

    users[username] = {
        password: simpleHash(password),
        createdAt: Date.now(),
        failedAttempts: { count: 0, lockoutUntil: null }
    };

    saveUsers(users);
    return { success: true };
}

// Create default user if not exists
function ensureDefaultUser() {
    const users = getUsers();
    if (!users['123']) {
        users['123'] = {
            password: simpleHash('123'),
            createdAt: Date.now(),
            failedAttempts: { count: 0, lockoutUntil: null }
        };
        saveUsers(users);
        console.log('Default user "123" created');
    }
}

function loginUser(username, password) {
    const users = getUsers();

    if (!users[username]) {
        return { success: false, error: 'Usuario no encontrado' };
    }

    if (isAccountLocked(username)) {
        const remainingTime = getRemainingLockoutTime(username);
        const minutes = Math.ceil(remainingTime / 60000);
        return {
            success: false,
            error: `Cuenta bloqueada. Intenta nuevamente en ${minutes} minuto${minutes !== 1 ? 's' : ''}`,
            locked: true
        };
    }

    if (users[username].password !== simpleHash(password)) {
        const attempts = recordFailedAttempt(username);
        const remainingAttempts = RETRY_CONFIG.maxAttempts - attempts.count;

        if (attempts.lockoutUntil) {
            const minutes = Math.ceil(RETRY_CONFIG.lockoutDuration / 60000);
            return {
                success: false,
                error: `Demasiados intentos fallidos. Cuenta bloqueada por ${minutes} minutos`,
                locked: true
            };
        }

        return {
            success: false,
            error: `Contraseña incorrecta. Te quedan ${remainingAttempts} intento${remainingAttempts !== 1 ? 's' : ''}`
        };
    }

    clearFailedAttempts(username);
    setCurrentUser(username);
    return { success: true };
}

function logout() {
    clearCurrentUser();
    APP_STATE.typebotSessionId = null;
    APP_STATE.messages = [];
    switchScreen('loginScreen');
}

// ==============================
// Typebot API Integration
// ==============================

async function startTypebotChat() {
    try {
        setLoading(true);

        const response = await fetch(TYPEBOT_CONFIG.startChatUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });

        if (!response.ok) {
            throw new Error('Failed to start chat');
        }

        const data = await response.json();
        APP_STATE.typebotSessionId = data.sessionId;

        // Display initial messages if any
        if (data.messages && data.messages.length > 0) {
            clearMessages();
            data.messages.forEach(msg => {
                displayBotMessage(msg.content || msg.text || msg);
            });
        }

        // Enable input
        enableChatInput();

        setLoading(false);
        return { success: true, data };

    } catch (error) {
        setLoading(false);
        console.error('Error starting chat:', error);
        displayBotMessage('Error al iniciar el chat. Por favor, intenta nuevamente más tarde.');
        return { success: false, error: error.message };
    }
}

async function sendMessageToTypebot(message) {
    if (!APP_STATE.typebotSessionId) {
        console.error('No session ID available');
        return { success: false, error: 'No session ID' };
    }

    try {
        const response = await fetch(TYPEBOT_CONFIG.continueChat(APP_STATE.typebotSessionId), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ message })
        });

        if (!response.ok) {
            throw new Error('Failed to send message');
        }

        const data = await response.json();

        // Display bot responses
        if (data.messages && data.messages.length > 0) {
            data.messages.forEach(msg => {
                displayBotMessage(msg.content || msg.text || msg);
            });
        }

        return { success: true, data };

    } catch (error) {
        console.error('Error sending message:', error);
        displayBotMessage('Error al enviar el mensaje. Por favor, verifica tu conexión.');
        return { success: false, error: error.message };
    }
}

// ==============================
// UI Functions
// ==============================

function showError(elementId, message) {
    const errorElement = document.getElementById(elementId);
    errorElement.textContent = message;
    errorElement.classList.add('show');

    setTimeout(() => {
        errorElement.classList.remove('show');
    }, 5000);
}

function clearMessages() {
    const messagesContainer = document.getElementById('messages');
    messagesContainer.innerHTML = '';
}

function displayUserMessage(message) {
    const messagesContainer = document.getElementById('messages');
    const messageGroup = document.createElement('div');
    messageGroup.className = 'message-group user-message';

    messageGroup.innerHTML = `
        <div class="message-avatar">
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                <circle cx="16" cy="16" r="16" fill="#a3ce13"/>
                <path d="M16 16C17.6569 16 19 14.6569 19 13C19 11.3431 17.6569 10 16 10C14.3431 10 13 11.3431 13 13C13 14.6569 14.3431 16 16 16Z" fill="white"/>
                <path d="M16 18C12.6863 18 10 20.6863 10 24H22C22 20.6863 19.3137 18 16 18Z" fill="white"/>
            </svg>
        </div>
        <div class="message-content">
            <div class="message-bubble user">
                <p>${escapeHtml(message)}</p>
            </div>
            <span class="message-time">${getCurrentTimestamp()}</span>
        </div>
    `;

    messagesContainer.appendChild(messageGroup);
    scrollToBottom();
}

function displayBotMessage(message) {
    const messagesContainer = document.getElementById('messages');
    const messageGroup = document.createElement('div');
    messageGroup.className = 'message-group bot-message';

    // Handle different message formats
    let messageText = '';
    if (typeof message === 'string') {
        messageText = message;
    } else if (message.type === 'richText' && message.richText) {
        // Typebot richText format at root level
        messageText = parseRichText(message.richText);
    } else if (message.type === 'text' && message.content) {
        // Typebot text message format with richText
        if (typeof message.content === 'object' && message.content.richText) {
            messageText = parseRichText(message.content.richText);
        } else if (typeof message.content === 'string') {
            messageText = message.content;
        } else {
            messageText = parseRichTextContent(message.content);
        }
    } else if (message.content) {
        // Check if content is richText object or array
        if (typeof message.content === 'object' && message.content.richText) {
            messageText = parseRichText(message.content.richText);
        } else if (Array.isArray(message.content)) {
            messageText = parseRichTextContent(message.content);
        } else if (typeof message.content === 'string') {
            messageText = message.content;
        } else {
            messageText = parseRichTextContent(message.content);
        }
    } else if (message.text) {
        messageText = message.text;
    } else {
        messageText = JSON.stringify(message);
    }

    messageGroup.innerHTML = `
        <div class="message-avatar">
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                <circle cx="16" cy="16" r="16" fill="#067882"/>
                <path d="M12 16C12 14.8954 12.8954 14 14 14H18C19.1046 14 20 14.8954 20 16V18C20 19.1046 19.1046 20 18 20H14C12.8954 20 12 19.1046 12 18V16Z" fill="white"/>
                <circle cx="14" cy="12" r="1" fill="white"/>
                <circle cx="18" cy="12" r="1" fill="white"/>
            </svg>
        </div>
        <div class="message-content">
            <div class="message-bubble bot">
                <p>${escapeHtml(messageText)}</p>
            </div>
            <span class="message-time">${getCurrentTimestamp()}</span>
        </div>
    `;

    messagesContainer.appendChild(messageGroup);
    scrollToBottom();
}

// Helper function to parse Typebot richText array format
function parseRichText(richTextArray) {
    if (!Array.isArray(richTextArray)) return '';

    return richTextArray.map(item => {
        if (typeof item === 'string') return item;
        if (item.type === 'p' && item.children) {
            return item.children.map(child => {
                if (typeof child === 'string') return child;
                if (child.text) return child.text;
                return '';
            }).join('');
        }
        if (item.children) {
            return parseRichText(item.children);
        }
        if (item.text) return item.text;
        return '';
    }).join('\n');
}

// Helper function to parse richText content object or array
function parseRichTextContent(content) {
    if (Array.isArray(content)) {
        return content.map(item => {
            if (typeof item === 'string') return item;
            if (item.text) return item.text;
            if (item.children) {
                return parseRichTextContent(item.children);
            }
            if (item.type === 'p' && item.children) {
                return item.children.map(child => {
                    if (typeof child === 'string') return child;
                    if (child.text) return child.text;
                    return '';
                }).join('');
            }
            return '';
        }).join('');
    }
    if (typeof content === 'object') {
        if (content.richText) {
            return parseRichText(content.richText);
        }
        if (content.text) return content.text;
        if (content.children) {
            return parseRichTextContent(content.children);
        }
    }
    if (typeof content === 'string') return content;
    return '';
}

function showTypingIndicator() {
    const messagesContainer = document.getElementById('messages');
    const typingIndicator = document.createElement('div');
    typingIndicator.className = 'message-group bot-message';
    typingIndicator.id = 'typingIndicator';

    typingIndicator.innerHTML = `
        <div class="message-avatar">
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                <circle cx="16" cy="16" r="16" fill="#067882"/>
                <path d="M12 16C12 14.8954 12.8954 14 14 14H18C19.1046 14 20 14.8954 20 16V18C20 19.1046 19.1046 20 18 20H14C12.8954 20 12 19.1046 12 18V16Z" fill="white"/>
                <circle cx="14" cy="12" r="1" fill="white"/>
                <circle cx="18" cy="12" r="1" fill="white"/>
            </svg>
        </div>
        <div class="message-content">
            <div class="typing-indicator">
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
            </div>
        </div>
    `;

    messagesContainer.appendChild(typingIndicator);
    scrollToBottom();
}

function hideTypingIndicator() {
    const typingIndicator = document.getElementById('typingIndicator');
    if (typingIndicator) {
        typingIndicator.remove();
    }
}

function scrollToBottom() {
    const messagesContainer = document.getElementById('messagesContainer');
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function enableChatInput() {
    document.getElementById('messageInput').disabled = false;
    document.getElementById('sendBtn').disabled = false;
}

function disableChatInput() {
    document.getElementById('messageInput').disabled = true;
    document.getElementById('sendBtn').disabled = true;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ==============================
// Event Handlers
// ==============================

// Toggle between login and register forms
document.getElementById('showRegister').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('loginForm').classList.add('hidden');
    document.getElementById('registerForm').classList.remove('hidden');
    document.getElementById('loginError').classList.remove('show');
});

document.getElementById('showLogin').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('registerForm').classList.add('hidden');
    document.getElementById('loginForm').classList.remove('hidden');
    document.getElementById('registerError').classList.remove('show');
});

// Register form submission
document.getElementById('registerForm').addEventListener('submit', (e) => {
    e.preventDefault();

    const username = document.getElementById('registerUsername').value.trim();
    const password = document.getElementById('registerPassword').value;
    const passwordConfirm = document.getElementById('registerPasswordConfirm').value;

    if (password !== passwordConfirm) {
        showError('registerError', 'Las contraseñas no coinciden');
        return;
    }

    const result = registerUser(username, password);

    if (result.success) {
        // Auto-login after registration
        setCurrentUser(username);
        initializeChatScreen();
    } else {
        showError('registerError', result.error);
    }
});

// Login form submission
document.getElementById('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();

    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    const result = loginUser(username, password);

    if (result.success) {
        initializeChatScreen();
    } else {
        if (result.locked) {
            const lockoutMsg = document.getElementById('lockoutMessage');
            lockoutMsg.textContent = result.error;
            lockoutMsg.classList.add('show');
            setTimeout(() => {
                lockoutMsg.classList.remove('show');
            }, 8000);
        } else {
            showError('loginError', result.error);
        }
    }
});

// Logout button
document.getElementById('logoutBtn').addEventListener('click', () => {
    if (confirm('¿Estás seguro de que deseas cerrar sesión?')) {
        logout();
    }
});

// Message form submission
document.getElementById('messageForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const input = document.getElementById('messageInput');
    const message = input.value.trim();

    if (!message) return;

    // Display user message
    displayUserMessage(message);
    input.value = '';

    // Show typing indicator
    showTypingIndicator();

    // Send to Typebot
    const result = await sendMessageToTypebot(message);

    // Hide typing indicator
    hideTypingIndicator();

    if (!result.success) {
        console.error('Failed to send message:', result.error);
    }
});

// ==============================
// Initialization
// ==============================

function initializeChatScreen() {
    const username = getCurrentUser();
    if (!username) {
        switchScreen('loginScreen');
        return;
    }

    // Update UI with current user
    document.getElementById('currentUser').textContent = username;

    // Switch to chat screen
    switchScreen('chatScreen');

    // Start Typebot chat
    startTypebotChat();
}

// Check if user is already logged in on page load
window.addEventListener('DOMContentLoaded', () => {
    ensureDefaultUser();
    const currentUser = getCurrentUser();

    if (currentUser) {
        initializeChatScreen();
    } else {
        switchScreen('loginScreen');
    }
});
