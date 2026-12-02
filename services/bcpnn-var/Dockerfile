# BCPNN VaR API: the UC2 BCPNN VaR model served for AlphaVision.
# Built on the extra-brain-intrinsic image so the model code is byte-identical.
# Build that first:  cd extra-brain-intrinsic && docker compose build backend
ARG BXAI_IMAGE=bxai-backend:0.1.0
FROM ${BXAI_IMAGE}

WORKDIR /app
COPY --chown=10001:10001 app.py /app/bcpnn_var_app.py

ENV BCPNN_MODEL_DIR=/data/uc2/model \
    PYTHONPATH=/app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"

CMD ["uvicorn", "bcpnn_var_app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
