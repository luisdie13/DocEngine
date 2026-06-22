const API_URL = 'http://localhost:3001';
let socket;

// Initialize Socket.io connection
function initializeSocket() {
    socket = io(API_URL, {
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        reconnectionAttempts: 5
    });

    socket.on('connect', () => {
        console.log('Connected to WebSocket server');
        showMessage('Connected to server', 'success');
    });

    socket.on('document-status-update', (data) => {
        console.log('Status update:', data);
        loadDocuments();
    });

    socket.on('document:deleted', (data) => {
        console.log('Document deleted:', data);
        showMessage(`Document "${data.fileName}" was deleted`, 'info');
        loadDocuments();
    });

    socket.on('disconnect', () => {
        console.log('Disconnected from WebSocket server');
        showMessage('Disconnected from server', 'error');
    });

    socket.on('error', (error) => {
        console.error('WebSocket error:', error);
    });
}

// Get DOM elements
const generateBtn = document.getElementById('generateBtn');
const formatJsonBtn = document.getElementById('formatJsonBtn');
const refreshBtn = document.getElementById('refreshBtn');
const jsonEditor = document.getElementById('jsonEditor');
const templateType = document.getElementById('templateType');
const statusFilter = document.getElementById('statusFilter');
const templateFilter = document.getElementById('templateFilter');
const documentsBody = document.getElementById('documentsBody');
const generationStatus = document.getElementById('generationStatus');

// Event listeners
generateBtn.addEventListener('click', generateDocument);
formatJsonBtn.addEventListener('click', formatJSON);
refreshBtn.addEventListener('click', loadDocuments);
statusFilter.addEventListener('change', loadDocuments);
templateFilter.addEventListener('change', loadDocuments);

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    initializeSocket();
    loadDocuments();
});

// Generate document
async function generateDocument() {
    try {
        const jsonText = jsonEditor.value.trim();
        
        if (!jsonText) {
            showMessage('Please enter JSON data', 'error');
            return;
        }

        let documentData;
        try {
            documentData = JSON.parse(jsonText);
        } catch (e) {
            showMessage('Invalid JSON: ' + e.message, 'error');
            return;
        }

        showMessage('Generating document...', 'info');
        generateBtn.disabled = true;

        const response = await fetch(`${API_URL}/api/documents/generate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                templateType: templateType.value,
                documentData: documentData
            })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Error generating document');
        }

        const result = await response.json();
        showMessage('Document generated successfully: ' + result.id, 'success');
        jsonEditor.value = '';
        
        setTimeout(() => {
            loadDocuments();
        }, 500);

    } catch (error) {
        console.error('Error:', error);
        showMessage('Error: ' + error.message, 'error');
    } finally {
        generateBtn.disabled = false;
    }
}

// Format JSON
function formatJSON() {
    try {
        const jsonText = jsonEditor.value.trim();
        if (!jsonText) {
            showMessage('JSON area is empty', 'error');
            return;
        }
        
        const parsed = JSON.parse(jsonText);
        jsonEditor.value = JSON.stringify(parsed, null, 2);
        showMessage('JSON formatted successfully', 'success');
    } catch (error) {
        showMessage('Invalid JSON: ' + error.message, 'error');
    }
}

// Load documents
async function loadDocuments() {
    try {
        const status = statusFilter.value;
        const template = templateFilter.value;
        
        let url = `${API_URL}/api/documents?limit=50`;
        if (status) url += `&status=${status}`;
        if (template) url += `&template_type=${template}`;

        const response = await fetch(url);
        
        if (!response.ok) {
            throw new Error('Error loading documents');
        }

        const data = await response.json();
        displayDocuments(data.documents || []);

    } catch (error) {
        console.error('Error:', error);
        showMessage('Error loading documents: ' + error.message, 'error');
    }
}

// Display documents in table
function displayDocuments(documents) {
    if (documents.length === 0) {
        documentsBody.innerHTML = '<tr><td colspan="6" class="loading">No hay documentos</td></tr>';
        return;
    }

    documentsBody.innerHTML = documents.map(doc => `
        <tr>
            <td title="${doc.id}">${doc.id.substring(0, 8)}...</td>
            <td>${getTemplateLabel(doc.template_type)}</td>
            <td>
                <span class="status-badge status-${doc.status}">
                    ${getStatusLabel(doc.status)}
                </span>
            </td>
            <td>
                ${doc.file_url ? `<a href="${doc.file_url}" target="_blank">Descargar</a>` : 'Pendiente'}
                ${doc.error_reason ? `<div class="error-tooltip">${doc.error_reason}</div>` : ''}
            </td>
            <td>${formatDate(doc.created_at)}</td>
            <td>
                <div class="action-buttons">
                    <button onclick="viewDetails('${doc.id}')" title="Ver detalles">Info</button>
                    ${doc.status === 'completed' && doc.file_url ? `<button onclick="downloadFile('${doc.file_url}')" title="Descargar">Descargar</button>` : ''}
                    <button onclick="deleteDocument('${doc.id}')" class="btn-delete" title="Eliminar documento">🗑️ Eliminar</button>
                </div>
            </td>
        </tr>
    `).join('');
}

// View document details
async function viewDetails(documentId) {
    try {
        const response = await fetch(`${API_URL}/api/documents/${documentId}`);
        
        if (!response.ok) {
            throw new Error('Error fetching details');
        }

        const doc = await response.json();
        const details = `
Document Details:
- ID: ${doc.id}
- Type: ${getTemplateLabel(doc.template_type)}
- Status: ${getStatusLabel(doc.status)}
- Created: ${formatDate(doc.created_at)}
- Updated: ${formatDate(doc.updated_at)}
- Completed: ${doc.completed_at ? formatDate(doc.completed_at) : 'N/A'}
- File: ${doc.file_url || 'N/A'}
- Error: ${doc.error_reason || 'None'}
- Data: ${JSON.stringify(doc.document_data, null, 2)}
        `;
        
        alert(details);
    } catch (error) {
        showMessage('Error fetching details: ' + error.message, 'error');
    }
}

// Download file
function downloadFile(url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = url.split('/').pop();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

// Delete document
async function deleteDocument(documentId) {
    // Show confirmation dialog
    const confirmed = window.confirm('Are you sure you want to delete this document? This action cannot be undone.');
    
    if (!confirmed) {
        return;
    }

    try {
        showMessage('Deleting document...', 'info');

        const response = await fetch(`${API_URL}/api/documents/${documentId}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json'
            }
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Error deleting document');
        }

        const result = await response.json();
        showMessage(`Document "${result.fileName}" deleted successfully`, 'success');
        
        // Reload documents list
        setTimeout(() => {
            loadDocuments();
        }, 500);

    } catch (error) {
        console.error('Error:', error);
        showMessage('Error: ' + error.message, 'error');
    }
}

// Utility functions
function getStatusLabel(status) {
    const labels = {
        'queued': 'Pendiente',
        'processing': 'Procesando',
        'completed': 'Completado',
        'failed': 'Fallido'
    };
    return labels[status] || status;
}

function getTemplateLabel(template) {
    const labels = {
        'invoice': 'Factura',
        'report': 'Reporte',
        'certificate': 'Certificado'
    };
    return labels[template] || template;
}

function formatDate(dateString) {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString();
}

function showMessage(message, type = 'info') {
    const statusDiv = document.getElementById('generationStatus');
    statusDiv.textContent = message;
    statusDiv.className = `status-message show ${type}`;
    
    setTimeout(() => {
        statusDiv.classList.remove('show');
    }, 5000);
}
