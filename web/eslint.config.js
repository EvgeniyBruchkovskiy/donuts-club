import tseslint from "typescript-eslint";

export default tseslint.config({ ignores: ["dist/**", "posapp-dist/**"] }, ...tseslint.configs.recommended);
