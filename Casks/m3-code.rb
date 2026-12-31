cask "m3-code" do
  version "0.1.98"
  sha256 "479406a6b5b133b66188b0ec93786ad1d65287529e1e39df4d25cd44c8bb901b"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
