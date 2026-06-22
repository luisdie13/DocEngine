-- Create database
CREATE DATABASE docengine_x;

-- Connect to the database
\c docengine_x;

-- Create ENUM types
CREATE TYPE document_status AS ENUM ('queued', 'processing', 'completed', 'failed');
CREATE TYPE template_type AS ENUM ('invoice', 'report', 'certificate');

-- Create Public_Documents table
CREATE TABLE public_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    status document_status NOT NULL DEFAULT 'queued',
    template_type template_type NOT NULL,
    file_url VARCHAR(500),
    error_reason TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP,
    document_data JSONB NOT NULL,
    file_name VARCHAR(255),
    file_size INTEGER,
    generation_time_ms INTEGER
);

-- Create indexes for better query performance
CREATE INDEX idx_public_documents_status ON public_documents(status);
CREATE INDEX idx_public_documents_created_at ON public_documents(created_at DESC);
CREATE INDEX idx_public_documents_template_type ON public_documents(template_type);

-- Create audit log table
CREATE TABLE document_audit_log (
    id SERIAL PRIMARY KEY,
    document_id UUID NOT NULL,
    action VARCHAR(50) NOT NULL,
    old_status document_status,
    new_status document_status,
    timestamp TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (document_id) REFERENCES public_documents(id) ON DELETE CASCADE
);

-- Create index on audit log
CREATE INDEX idx_audit_log_document_id ON document_audit_log(document_id);
CREATE INDEX idx_audit_log_timestamp ON document_audit_log(timestamp DESC);

-- Create function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create trigger for updated_at
CREATE TRIGGER update_public_documents_updated_at BEFORE UPDATE ON public_documents
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Create function for audit logging
CREATE OR REPLACE FUNCTION log_document_status_change()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO document_audit_log (document_id, action, old_status, new_status)
        VALUES (NEW.id, 'STATUS_CHANGE', OLD.status, NEW.status);
    END IF;
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create trigger for audit logging
CREATE TRIGGER audit_document_status_change AFTER UPDATE ON public_documents
    FOR EACH ROW EXECUTE FUNCTION log_document_status_change();

-- Seed initial data (optional)
INSERT INTO public_documents (status, template_type, file_name, document_data)
VALUES (
    'queued',
    'invoice',
    'sample-invoice.pdf',
    '{"customerName": "John Doe", "amount": 1000, "invoiceNumber": "INV-001"}'
);

-- Create optimized composite indexes for common search patterns
CREATE INDEX IF NOT EXISTS idx_documents_status_template_created 
ON public_documents(status, template_type, created_at DESC);

-- Create partial index for failed documents (filtered)
CREATE INDEX IF NOT EXISTS idx_documents_failed_recent 
ON public_documents(status, created_at DESC) 
WHERE status = 'failed';
