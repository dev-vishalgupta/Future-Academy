/**
 * Future Academy — Account Deletion Request Form Handler
 *
 * Posts validated account deletion requests to the server-side endpoint
 * `/api/delete-account` (Vercel Serverless Function).
 *
 * IMPORTANT: Never displays a success confirmation unless the backend
 * explicitly confirms HTTP 2xx with `{ ok: true, referenceId }`.
 */

(function () {
    'use strict';

    const form = document.getElementById('accountDeletionForm');
    if (!form) return;

    const submitBtn = document.getElementById('submitDeletionBtn');
    const statusPanel = document.getElementById('deletionStatusPanel');
    const loadedAtInput = document.getElementById('formLoadedAt');

    // Record load timestamp for basic bot/timing check (verified server-side)
    const formLoadedAt = Date.now();
    if (loadedAtInput) {
        loadedAtInput.value = String(formLoadedAt);
    }

    const validators = {
        fullName(value) {
            if (!value) return 'Please enter the full name on the account.';
            if (value.length < 2 || value.length > 100) {
                return 'Full name must be between 2 and 100 characters.';
            }
            return '';
        },
        accountIdentifier(value) {
            if (!value) return 'Please enter the admission number or account identifier.';
            if (value.length < 3 || value.length > 80) {
                return 'Identifier must be between 3 and 80 characters.';
            }
            return '';
        },
        email(value) {
            if (!value) return ''; // Optional if unavailable
            if (value.length > 150) return 'Email address is too long.';
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
                return 'Please enter a valid email address or leave this field blank.';
            }
            return '';
        },
        mobile(value) {
            if (!value) return 'Please enter the registered mobile number.';
            const digits = value.replace(/\D/g, '');
            if (digits.length < 10 || digits.length > 15) {
                return 'Please enter a valid mobile number (10 to 15 digits).';
            }
            return '';
        },
        reason(value) {
            if (value.length > 1000) {
                return 'Reason must be 1,000 characters or fewer.';
            }
            return '';
        }
    };

    function setFieldError(fieldName, message) {
        const input = form.querySelector(`[name="${fieldName}"]`);
        const errEl = document.getElementById(`err-${fieldName}`);
        if (input && input.type !== 'radio' && input.type !== 'checkbox') {
            input.classList.toggle('is-invalid', Boolean(message));
            input.setAttribute('aria-invalid', message ? 'true' : 'false');
        }
        if (errEl) {
            errEl.textContent = message || '';
            errEl.classList.toggle('visible', Boolean(message));
        }
    }

    function validateAll() {
        let valid = true;

        Object.keys(validators).forEach((name) => {
            const field = form.elements[name];
            if (!field) return;
            const msg = validators[name](field.value.trim());
            setFieldError(name, msg);
            if (msg) valid = false;
        });

        // Account type
        const selectedType = form.querySelector('input[name="accountType"]:checked');
        if (!selectedType || !['student', 'teacher'].includes(selectedType.value)) {
            setFieldError('accountType', 'Please select whether this is a Student or Teacher account.');
            valid = false;
        } else {
            setFieldError('accountType', '');
        }

        // Confirmation checkbox
        const confirmed = form.elements.confirmDeletion && form.elements.confirmDeletion.checked;
        if (!confirmed) {
            setFieldError('confirmDeletion', 'Please confirm that you understand the effect of requesting account deletion.');
            valid = false;
        } else {
            setFieldError('confirmDeletion', '');
        }

        return valid;
    }

    function clearStatus() {
        statusPanel.className = 'status-panel';
        statusPanel.innerHTML = '';
        statusPanel.setAttribute('aria-hidden', 'true');
    }

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = String(str);
        return div.innerHTML;
    }

    function showSuccess(data) {
        const ref = escapeHtml(data.referenceId || 'Pending');
        const submittedAt = data.submittedAt
            ? escapeHtml(new Date(data.submittedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))
            : 'Just now';

        statusPanel.className = 'status-panel success visible';
        statusPanel.setAttribute('role', 'status');
        statusPanel.setAttribute('aria-hidden', 'false');
        statusPanel.innerHTML = `
            <h3><i class="fas fa-circle-check"></i> Request Received</h3>
            <p>Your Future Academy account deletion request has been securely recorded for review by Future Academy (Designated Officer: Nawlesh Sir).</p>
            <div class="ref-badge">Reference ID: ${ref}</div>
            <p><strong>Submitted:</strong> ${submittedAt}</p>
            <p>Please save your reference number. Authorised personnel may contact you using the registered details provided above solely to verify your identity before deleting the account and associated personal data.</p>
            <p><em>Reminder:</em> Deleting your application account does not automatically cancel an offline coaching admission or erase records that must legitimately be retained for accounting, legal, or institutional purposes.</p>
        `;
        statusPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function showError(title, message, extraHtml) {
        statusPanel.className = 'status-panel error visible';
        statusPanel.setAttribute('role', 'alert');
        statusPanel.setAttribute('aria-hidden', 'false');
        statusPanel.innerHTML = `
            <h3><i class="fas fa-triangle-exclamation"></i> ${escapeHtml(title)}</h3>
            <p>${escapeHtml(message)}</p>
            ${extraHtml || ''}
        `;
        statusPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Live field validation on blur/input
    Object.keys(validators).forEach((name) => {
        const field = form.elements[name];
        if (!field) return;
        field.addEventListener('blur', () => {
            setFieldError(name, validators[name](field.value.trim()));
        });
        field.addEventListener('input', () => {
            if (field.classList.contains('is-invalid')) {
                setFieldError(name, validators[name](field.value.trim()));
            }
        });
    });

    if (form.elements.confirmDeletion) {
        form.elements.confirmDeletion.addEventListener('change', (e) => {
            setFieldError(
                'confirmDeletion',
                e.target.checked ? '' : 'Please confirm that you understand the effect of requesting account deletion.'
            );
        });
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearStatus();

        if (!validateAll()) {
            const firstInvalid = form.querySelector('.is-invalid, .form-error.visible');
            if (firstInvalid) {
                firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            return;
        }

        const originalHtml = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Submitting Request...';

        const selectedType = form.querySelector('input[name="accountType"]:checked');
        const payload = {
            fullName: form.elements.fullName.value.trim(),
            accountIdentifier: form.elements.accountIdentifier.value.trim(),
            email: form.elements.email.value.trim(),
            mobile: form.elements.mobile.value.trim(),
            accountType: selectedType ? selectedType.value : '',
            reason: form.elements.reason.value.trim(),
            confirmDeletion: Boolean(form.elements.confirmDeletion.checked),
            website: form.elements.website ? form.elements.website.value : '', // honeypot
            formLoadedAt: Number(loadedAtInput ? loadedAtInput.value : formLoadedAt)
        };

        try {
            const response = await fetch('/api/delete-account', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            let result = null;
            try {
                result = await response.json();
            } catch (_) {
                result = null;
            }

            if (response.ok && result && result.ok === true && result.referenceId) {
                showSuccess(result);
                form.reset();
                if (loadedAtInput) {
                    loadedAtInput.value = String(Date.now());
                }
                return;
            }

            // Server responded with validation error
            if (response.status === 400 && result && result.fieldErrors) {
                Object.entries(result.fieldErrors).forEach(([k, msg]) => setFieldError(k, msg));
                showError(
                    'Please Review Your Details',
                    result.message || 'One or more fields require correction before submitting.'
                );
                return;
            }

            // Backend intentionally not configured yet (fail-closed — NO fake success)
            if (response.status === 503 && result && result.code === 'BACKEND_NOT_CONFIGURED') {
                showError(
                    'Online Submission Backend Pending Setup',
                    'Your request was NOT submitted or stored because the server-side deletion request backend has not been configured with delivery credentials yet. No data has been discarded silently.',
                    '<p>Please contact Future Academy directly (Designated Officer: Nawlesh Sir) at <a href="tel:+919309323018">+91 9309323018</a> or <a href="mailto:nawleshsir@gmail.com">nawleshsir@gmail.com</a> until the automated endpoint is enabled.</p>'
                );
                return;
            }

            if (response.status === 429) {
                showError(
                    'Too Many Requests',
                    (result && result.message) || 'Please wait a few minutes before submitting another deletion request.'
                );
                return;
            }

            showError(
                'Request Could Not Be Delivered',
                (result && result.message) ||
                'We could not confirm receipt of your request at this time. Your request was not marked as submitted. Please try again later or contact the institute directly.'
            );
        } catch (err) {
            showError(
                'Unable to Reach Submission Service',
                'A network or server error prevented us from delivering your account deletion request. Please check your connection and try again, or contact the institute directly at +91 9309323018.'
            );
        } finally {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalHtml;
        }
    });
})();
