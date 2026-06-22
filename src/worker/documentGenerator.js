const Handlebars = require('handlebars');
const puppeteer = require('puppeteer');
const pino = require('pino');
const fs = require('fs').promises;
const path = require('path');

const logger = pino();

// Load Handlebars helpers
Handlebars.registerHelper('formatDate', (date) => {
  return new Date(date).toLocaleDateString('es-ES');
});

Handlebars.registerHelper('formatCurrency', (amount) => {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'USD'
  }).format(amount);
});

Handlebars.registerHelper('eq', (a, b) => {
  return a === b;
});

// Template paths
const TEMPLATES_DIR = path.join(__dirname, '../templates');

// Load template file
async function loadTemplate(templateType) {
  try {
    const templatePath = path.join(TEMPLATES_DIR, `${templateType}.hbs`);
    const templateContent = await fs.readFile(templatePath, 'utf-8');
    return templateContent;
  } catch (error) {
    logger.error(`Failed to load template ${templateType}:`, error);
    throw new Error(`Template not found: ${templateType}`);
  }
}

// Compile and render template
async function renderTemplate(templateType, data) {
  try {
    const templateContent = await loadTemplate(templateType);
    const template = Handlebars.compile(templateContent);
    const html = template(data);
    return html;
  } catch (error) {
    logger.error('Failed to render template:', error);
    throw error;
  }
}

// Generate PDF from HTML
async function generatePDF(documentData, templateType) {
  let browser;
  try {
    logger.info(`Generating PDF for template: ${templateType}`);

    // Render template
    const html = await renderTemplate(templateType, documentData);

      // Launch Puppeteer
      browser = await puppeteer.launch({
        headless: 'new',
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
      });

    const page = await browser.newPage();

    // Set page content with timeout and fallback strategy
    try {
      logger.info('Attempting to load page with networkidle2 (15s timeout)');
      await page.setContent(html, {
        waitUntil: 'networkidle2',
        timeout: 15000 // 15 seconds timeout
      });
    } catch (error) {
      if (error.name === 'TimeoutError' || error.message.includes('timeout')) {
        logger.warn('networkidle2 timeout, falling back to domcontentloaded (5s timeout)');
        try {
          await page.setContent(html, {
            waitUntil: 'domcontentloaded',
            timeout: 5000 // 5 seconds fallback timeout
          });
        } catch (fallbackError) {
          logger.error('Fallback setContent also failed:', fallbackError);
          throw fallbackError;
        }
      } else {
        throw error;
      }
    }

    // Generate PDF with strict 15-second timeout
    const pdfBuffer = await page.pdf({
      format: 'A4',
      margin: {
        top: '20mm',
        right: '20mm',
        bottom: '20mm',
        left: '20mm'
      },
      printBackground: true,
      timeout: 15000 // 15 seconds strict timeout for PDF generation
    });

    logger.info(`PDF generated successfully, size: ${pdfBuffer.length} bytes`);

    return pdfBuffer;
  } catch (error) {
    logger.error('Failed to generate PDF:', error);
    throw error;
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

module.exports = {
  generatePDF,
  renderTemplate,
  loadTemplate
};
