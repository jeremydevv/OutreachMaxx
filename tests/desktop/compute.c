// Compile against the ggml headers for llama.cpp b13358. Only uses packaged
// math libraries. No model, provider, user files or network is involved.
#include <assert.h>
#include <ggml-backend.h>
#ifdef __APPLE__
#include <ggml-blas.h>
#include <ggml-cpu.h>
#include <ggml-metal.h>
#endif
#include <ggml.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned seed;
static float input(void) {
    seed = seed * 1664525u + 1013904223u;
    // Exact multiples of 1/16. All partial sums fit in a binary32 mantissa.
    return ((int)(seed >> 27) - 16) / 16.f;
}
static void verify(ggml_backend_t backend, int m, int k, int n, unsigned start) {
    const struct ggml_init_params p = {
        .mem_size = 8 * 1024 * 1024, .mem_buffer = NULL, .no_alloc = true};
    struct ggml_context *ctx = ggml_init(p);
    assert(ctx);
    struct ggml_tensor *a = ggml_new_tensor_2d(ctx, GGML_TYPE_F32, k, m);
    struct ggml_tensor *b = ggml_new_tensor_2d(ctx, GGML_TYPE_F32, k, n);
    struct ggml_tensor *c = ggml_mul_mat(ctx, a, b);
    assert(ggml_backend_supports_op(backend, c));
    struct ggml_cgraph *graph = ggml_new_graph(ctx);
    ggml_build_forward_expand(graph, c);
    ggml_backend_buffer_t buf = ggml_backend_alloc_ctx_tensors(ctx, backend);
    assert(buf && ggml_nelements(c) == m * n);
    float *lhs = malloc(ggml_nbytes(a)), *rhs = malloc(ggml_nbytes(b)),
          *out = malloc(ggml_nbytes(c));
    assert(lhs && rhs && out);
    seed = start;
    double peak = 0;
    for (int pass = 0; pass < 3; pass++) {
        for (int i = 0; i < m * k; i++)
            lhs[i] = input();
        for (int i = 0; i < n * k; i++)
            rhs[i] = input();
        ggml_backend_tensor_set(a, lhs, 0, ggml_nbytes(a));
        ggml_backend_tensor_set(b, rhs, 0, ggml_nbytes(b));
        enum ggml_status rc = ggml_backend_graph_compute(backend, graph);
        assert(rc == GGML_STATUS_SUCCESS);
        ggml_backend_synchronize(backend);
        ggml_backend_tensor_get(c, out, 0, ggml_nbytes(c));
        for (int j = 0; j < n; j++)
            for (int i = 0; i < m; i++) {
                double expected = 0;
                for (int q = 0; q < k; q++)
                    expected += (double)lhs[i * k + q] * rhs[j * k + q];
                double error = fabs(expected - out[j * m + i]);
                assert(isfinite(error));
                if (error > peak)
                    peak = error;
            }
    }
    ggml_backend_dev_t device = ggml_backend_get_device(backend);
    printf(
        "{\"backend\":\"%s\",\"device\":\"%s\",\"description\":\"%s\",\"buffer\":\"%s\",\"shape\":["
        "%d,%d,%d],\"seed\":%u,\"passes\":3,\"outputs\":%d,\"maximumAbsoluteError\":%.10g}\n",
        ggml_backend_name(backend), ggml_backend_dev_name(device),
        ggml_backend_dev_description(device), ggml_backend_buffer_name(buf), m, k, n, start,
        3 * m * n, peak);
    fflush(stdout);
    assert(peak == 0);
    free(lhs);
    free(rhs);
    free(out);
    ggml_backend_buffer_free(buf);
    ggml_free(ctx);
}
#ifdef __APPLE__
int main(void) {
    for (int i = 0; i < 3; i++) {
        ggml_backend_t be = i == 0   ? ggml_backend_cpu_init()
                            : i == 1 ? ggml_backend_blas_init()
                                     : ggml_backend_metal_init();
        assert(be);
        if (i == 0)
            ggml_backend_cpu_set_n_threads(be, 4);
        if (i == 1)
            ggml_backend_blas_set_n_threads(be, 4);
        if (i == 2)
            assert(ggml_backend_dev_type(ggml_backend_get_device(be)) ==
                   GGML_BACKEND_DEVICE_TYPE_GPU);
        verify(be, 128, 128, 128, 1);
        verify(be, 96, 160, 64, 17);
        ggml_backend_free(be);
    }
    return 0;
}
#else
int main(int argc, char **argv) {
    assert(argc == 2);
    ggml_backend_load_all_from_path(argv[1]);
    ggml_backend_t be = ggml_backend_init_by_type(GGML_BACKEND_DEVICE_TYPE_CPU, NULL);
    assert(be);
    ggml_backend_dev_t cpu = ggml_backend_get_device(be);
    assert(ggml_backend_dev_type(cpu) == GGML_BACKEND_DEVICE_TYPE_CPU);
    ggml_backend_reg_t reg = ggml_backend_dev_backend_reg(cpu);
    ggml_backend_set_n_threads_t set_threads =
        (ggml_backend_set_n_threads_t)ggml_backend_reg_get_proc_address(
            reg, "ggml_backend_set_n_threads");
    assert(set_threads);
    set_threads(be, 1);
    verify(be, 128, 128, 128, 1);
    verify(be, 96, 160, 64, 17);
    ggml_backend_free(be);
    return 0;
}
#endif
