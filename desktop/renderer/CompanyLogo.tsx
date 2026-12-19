import { memo, useState } from "react";
import { companyInitial, companyLogo } from "../../lib/company-logos";

export default memo(function CompanyLogo({ company }: { company: string }) {
  const logo = companyLogo(company);
  const [failed, setFailed] = useState("");
  return (
    <span className="company-logo" aria-hidden="true">
      {logo && failed !== logo.src
        ? <img alt="" src={logo.src} width={14} height={14} data-background={logo.background}
            loading="lazy" decoding="async" draggable={false} onError={() => setFailed(logo.src)} />
        : <span className="company-initial">{companyInitial(company)}</span>}
    </span>
  );
});
